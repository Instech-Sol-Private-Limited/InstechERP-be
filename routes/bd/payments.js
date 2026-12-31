// What clients are asked for, and when. BD asks, the client pays, Accounts confirms that the money is there.
const express = require('express');
const ChangeRequest = require('../../models/ChangeRequest');
const Invoice = require('../../models/Invoice');
const Payment = require('../../models/Payment');
const PaymentStage = require('../../models/PaymentStage');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const { protect } = require('../../middleware/auth');
const { fail, paymentsOnly, pick, projectsFor, readDay, route, runsAccounts, runsBd, same, worksInBd } = require('../../utils/bd/access');
const { byUrgency, stageEvent, stagesOf, viaInvoice, withStates } = require('../../utils/bd/stages');
const { assertOpen } = require('../../utils/accounts/periods');
const { settingsFor: accountsSettings } = require('../../utils/accounts/settings');
const { addDays, todayKey } = require('../../utils/calendar');
const { getCurrencySetting } = require('../../utils/currency');
const { tellDesk } = require('../../utils/notify');
const { recalcProjectFinancials } = require('../../utils/projectOps');

const router = express.Router();
router.use(protect, paymentsOnly);

const bdWork = (req, res, next) => (worksInBd(req.user) ? next() : next(fail(403, 'Only the BD team can do this.')));
const accountsWork = (req, res, next) => (runsAccounts(req.user) ? next() : next(fail(403, 'Only Accounts can confirm that money arrived.')));

async function findProject(req, id) {
  const project = await Project.findOne({ _id: id, ...(await projectsFor(req)) }).lean();
  if (!project) throw fail(404, 'Project not found, or it is not yours.');
  return project;
}
// The stage as it is stored, its project, and where it stands now.
async function find(req, ...states) {
  const stage = await PaymentStage.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!stage) throw fail(404, 'Payment not found.');
  const project = await findProject(req, stage.project);
  const [now] = await withStates(req.companyOwnerId, [stage.toObject()]);
  if (states.length && !states.includes(now.state)) throw fail(409, 'This payment has just changed. Refresh and look again.');
  return { stage, project, now };
}

router.get('/', route(async (req) => {
  const projects = await Project.find(await projectsFor(req)).select('name clientName platform type currency fixedAmount hourlyRate totalEarned bd status').populate('bd', 'name').sort('-createdAt').lean();
  const [stages, plans] = await Promise.all([
    stagesOf(req.companyOwnerId, projects.map((p) => p._id)),
    ProjectPlan.find({ project: { $in: projects.map((p) => p._id) } }).select('project milestones').lean(),
  ]);
  return {
    today: todayKey(),
    canAsk: worksInBd(req.user),
    canConfirm: runsAccounts(req.user),
    manages: runsBd(req.user),
    projects: projects.map((p) => ({ ...p, milestones: (plans.find((x) => same(x.project, p._id))?.milestones || []).map(({ _id, title, due, doneOn }) => ({ _id, title, due, doneOn })) })),
    stages: stages.sort(byUrgency),
  };
}));

async function read(req, stage, project) {
  const data = pick(req.body, ['title', 'about', 'amount', 'hours', 'milestone']);
  if (data.hours === '') data.hours = null;
  if (data.milestone === '') data.milestone = null;
  if (req.body.due !== undefined) data.due = readDay(req.body.due);
  if (data.milestone && !(await ProjectPlan.exists({ project: project._id, 'milestones._id': data.milestone }))) throw fail(400, 'Choose a milestone from the list.');
  stage.set({ ...data, currency: project.currency });
  // Together the payments of a fixed price cannot be more than the price and the changes that were agreed.
  if (project.type === 'fixed' && project.fixedAmount) {
    const [others, changes] = await Promise.all([
      PaymentStage.find({ project: project._id, _id: { $ne: stage._id } }).select('amount').lean(),
      ChangeRequest.find({ project: project._id, status: 'accepted', currency: project.currency }).select('price').lean(),
    ]);
    const limit = project.fixedAmount + changes.reduce((s, c) => s + (c.price || 0), 0);
    const sum = others.reduce((s, o) => s + o.amount, 0) + Number(stage.amount || 0);
    if (sum > limit + 0.005) throw fail(400, `The payments would add up to ${Math.round(sum * 100) / 100}, but the agreed price is ${limit} ${project.currency}. Change the price first.`);
  }
  return stage;
}

router.post('/', bdWork, route(async (req) => {
  const project = await findProject(req, req.body.project);
  const stage = await read(req, new PaymentStage({ owner: req.companyOwnerId, project: project._id }), project);
  await stage.save();
  return { _id: stage._id };
}, 201));

router.patch('/:id', bdWork, route(async (req) => {
  const { stage, project } = await find(req, 'planned', 'ready');
  await (await read(req, stage, project)).save();
  return null;
}));

router.delete('/:id', bdWork, route(async (req) => {
  await (await find(req, 'planned', 'ready')).stage.deleteOne();
  return null;
}));

// The client has been asked. For a direct client this makes the draft invoice that Accounts sends.
router.post('/:id/request', bdWork, route(async (req) => {
  const { stage, project, now } = await find(req, 'planned', 'ready');
  if (now.state === 'planned' && req.body.early !== true) throw fail(409, `${now.milestone ? now.milestone.title : 'The work'} is not finished yet.`);
  const today = todayKey();
  // One request at a time, so pressing twice makes one invoice.
  const claimed = await PaymentStage.updateOne({ _id: stage._id, updatedAt: stage.updatedAt }, { $set: { requestedOn: today, requestedBy: req.user._id, invoice: null } });
  if (!claimed.modifiedCount) throw fail(409, 'This payment has just changed. Refresh and look again.');
  if (viaInvoice(project)) {
    try {
      const { invoiceDays } = await accountsSettings(req.companyOwnerId);
      const invoice = await Invoice.create({
        owner: req.companyOwnerId, project: project._id, createdBy: req.user._id,
        clientName: project.clientName || project.name, clientEmail: project.clientEmail || '', currency: stage.currency, taxPercent: project.taxPercent || 0,
        issueDate: today, dueDate: addDays(today, invoiceDays),
        lines: [{ text: [stage.title, stage.about].filter(Boolean).join(': ').slice(0, 300), quantity: 1, price: stage.amount }],
      });
      await PaymentStage.updateOne({ _id: stage._id }, { invoice: invoice._id });
      await tellDesk(req.companyOwnerId, 'accounts', { title: `Send an invoice: ${project.name}`, message: `${stage.title}. ${req.user.name} prepared the draft.`, link: `/accounts?tab=invoices&open=${invoice._id}` });
    } catch (err) {
      await PaymentStage.updateOne({ _id: stage._id }, { requestedOn: null, requestedBy: null });
      throw err;
    }
  }
  stageEvent('requested', stage, project, req.user);
  return null;
}));

router.post('/:id/request/undo', bdWork, route(async (req) => {
  const { stage, now } = await find(req, 'requested');
  if (now.invoice && now.invoice.state !== 'draft') throw fail(409, 'The invoice has been sent. Ask Accounts to make it void first.');
  if (now.invoice) await Invoice.deleteOne({ _id: now.invoice._id, status: 'draft' });
  stage.set({ requestedOn: null, requestedBy: null, invoice: null });
  await stage.save();
  return null;
}));

router.post('/:id/reminder', bdWork, route(async (req) => {
  const { stage } = await find(req, 'requested');
  const note = String(req.body.note || '').trim();
  if (!note) throw fail(400, 'Write what the client said.');
  stage.reminders.push({ day: todayKey(), by: req.user._id, note });
  await stage.save();
  return null;
}));

// The client paid on the platform. The money is pending until Accounts sees it, so it does not count as income yet.
router.post('/:id/paid', bdWork, route(async (req) => {
  const { stage, project, now } = await find(req, 'planned', 'ready', 'requested');
  if (viaInvoice(project)) throw fail(409, 'This client pays by invoice. Accounts records the payment on the invoice.');
  if (now.state !== 'requested' && project.type !== 'hourly') throw fail(409, 'Ask the client for the payment first.');
  const day = readDay(req.body.day, { past: true }) || todayKey();
  await assertOpen(req.companyOwnerId, day);
  const { usdToPkrRate } = await getCurrencySetting(req.companyOwnerId);
  const fee = Math.round(stage.amount * (project.serviceFeePercent || 0)) / 100;
  const payment = new Payment({
    user: project.user, project: project._id, date: new Date(day), currency: stage.currency, exchangeRateSnapshot: usdToPkrRate, amount: stage.amount, feeAmount: fee, netAmount: stage.amount - fee,
    status: 'pending', hours: stage.hours, rateSnapshot: project.hourlyRate || null, paymentMethod: { upwork: 'Upwork', fiverr: 'Fiverr' }[project.platform] || null, note: stage.title,
  });
  await payment.validate();
  const claimed = await PaymentStage.updateOne({ _id: stage._id, updatedAt: stage.updatedAt }, { $set: { payment: payment._id, requestedOn: stage.requestedOn || day, requestedBy: stage.requestedBy || req.user._id } });
  if (!claimed.modifiedCount) throw fail(409, 'This payment has just changed. Refresh and look again.');
  await payment.save();
  await recalcProjectFinancials(project._id, req.companyOwnerId);
  stageEvent('paid', stage, project, req.user);
  await tellDesk(req.companyOwnerId, 'accounts', { title: `Client paid: ${project.name}`, message: `${stage.title}. Confirm it when the money is available.`, link: '/accounts?tab=clients' });
  return null;
}));

// Accounts sees the money: from now on it is income.
router.post('/:id/confirm', accountsWork, route(async (req) => {
  const { stage, project } = await find(req, 'clearing');
  const day = readDay(req.body.day, { past: true }) || todayKey();
  const payment = await Payment.findById(stage.payment);
  const fee = req.body.feeAmount === undefined || req.body.feeAmount === '' ? payment.feeAmount : Number(req.body.feeAmount);
  if (!(fee >= 0) || fee > payment.amount) throw fail(400, 'The fee cannot be more than the amount.');
  await assertOpen(req.companyOwnerId, payment.date, day);
  payment.set({ status: 'received', date: new Date(day), feeAmount: fee, netAmount: Math.round((payment.amount - fee) * 100) / 100 });
  await payment.save();
  await recalcProjectFinancials(project._id, req.companyOwnerId);
  stageEvent('confirmed', stage, project, req.user);
  return null;
}));

// Pressed by mistake, or the money never came.
router.post('/:id/paid/undo', route(async (req) => {
  const { stage, project } = await find(req, 'clearing');
  await assertOpen(req.companyOwnerId, (await Payment.findById(stage.payment).select('date').lean()).date);
  if (!(await Payment.findOneAndDelete({ _id: stage.payment, status: 'pending' }))) throw fail(409, 'Accounts has just confirmed this payment.');
  stage.payment = null;
  await stage.save();
  await recalcProjectFinancials(project._id, req.companyOwnerId);
  return null;
}));

module.exports = router;
