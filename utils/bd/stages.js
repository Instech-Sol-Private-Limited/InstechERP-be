// Where every client payment stands, and who has to do something about it.
const Invoice = require('../../models/Invoice');
const Payment = require('../../models/Payment');
const PaymentStage = require('../../models/PaymentStage');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const { withPayments } = require('../accounts/invoices');
const { addDays, todayKey } = require('../calendar');
const { emitEvent } = require('../events');
const { tellUsers } = require('../notify');
const { linkTo: projectLink } = require('../projects/events');
const { bdManagers } = require('./access');

// How long a client has to look at delivered work, and how long the platform then holds the money.
// https://support.upwork.com/hc/en-us/articles/211063718
// https://help.fiverr.com/hc/en-us/articles/360010560178
const RULES = { upwork: { review: 14, hold: 5 }, fiverr: { review: 8, hold: 14 } };
const OTHER_DAYS = 7;
const viaInvoice = (project) => project.platform === 'direct';

const keyOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null);

// planned > ready (ask the client now) > requested > clearing (the client paid, Accounts has not seen it yet) > paid
async function withStates(owner, stages) {
  const today = todayKey();
  const ids = (key) => stages.map((s) => s[key]).filter(Boolean);
  const [projects, plans, payments, invoices] = await Promise.all([
    Project.find({ _id: { $in: ids('project') } }).select('name clientName platform type bd status').populate('bd', 'name').lean(),
    ProjectPlan.find({ project: { $in: ids('project') } }).select('project milestones deliveredOn').lean(),
    Payment.find({ _id: { $in: ids('payment') } }).select('status date amount netAmount currency').lean(),
    Invoice.find({ _id: { $in: ids('invoice') } }).lean().then((rows) => withPayments(owner, rows)),
  ]);
  const by = (list, id, key = '_id') => (id ? list.find((x) => String(x[key]) === String(id)) : undefined);
  return stages.flatMap((s) => {
    const project = by(projects, s.project);
    if (!project) return [];
    const plan = by(plans, s.project, 'project');
    const milestone = by(plan?.milestones || [], s.milestone);
    const payment = by(payments, s.payment);
    const invoice = by(invoices, s.invoice);
    const billed = invoice && invoice.status !== 'void' ? invoice : null;
    // Without an invoice that still stands, a direct client has not been asked.
    const requestedOn = s.invoice && !billed ? null : s.requestedOn;
    const readyOn = milestone ? milestone.doneOn : s.readyOn || plan?.deliveredOn || null;
    const due = milestone ? milestone.due : s.due;
    const state = payment ? (payment.status === 'pending' ? 'clearing' : 'paid') : billed?.state === 'paid' ? 'paid' : requestedOn ? 'requested' : readyOn ? 'ready' : 'planned';
    const expectedOn = state !== 'requested' ? null : billed ? billed.dueDate : addDays(requestedOn, RULES[project.platform]?.review || OTHER_DAYS);
    return [{
      ...s,
      project,
      milestone: milestone ? { _id: milestone._id, title: milestone.title, due: milestone.due, doneOn: milestone.doneOn } : null,
      requestedOn, readyOn, due, state, expectedOn,
      paidOn: payment ? keyOf(payment.date) : billed?.paidOn || null,
      clearsOn: state === 'clearing' && RULES[project.platform] ? addDays(keyOf(payment.date), RULES[project.platform].hold) : null,
      invoice: billed ? { _id: billed._id, number: billed.number, state: billed.state, left: billed.left } : null,
      payment: payment || null,
      late: (state === 'requested' && expectedOn < today) || (state === 'planned' && !!due && due < today),
    }];
  });
}

const RANK = { ready: 0, requested: 1, clearing: 2, planned: 3, paid: 4 };
const byUrgency = (a, b) => RANK[a.state] - RANK[b.state] || b.late - a.late || String(a.due || '9').localeCompare(String(b.due || '9'));

async function stagesOf(owner, projects) {
  const rows = await PaymentStage.find({ owner, project: { $in: projects } }).populate('requestedBy reminders.by', 'name').sort('createdAt').lean();
  return withStates(owner, rows);
}

const linkTo = (project) => projectLink(project, 'overview');
// No amounts: automations can send these to anyone.
const stageEvent = (what, stage, project, user) => emitEvent(`bd.payment.${what}`, {
  owner: stage.owner, actor: user?._id,
  record: { kind: 'payment_stage', id: stage._id, label: stage.title, link: linkTo(project) },
  data: { project: project.name, clientName: project.clientName },
  people: { bd: project.bd?._id || project.bd || null },
});

// Work that a payment waited for is done: tell whoever won the project, and the BD Managers, to ask for it now. Says whether there was any.
async function announceReady(owner, projectId, { milestone = null } = {}, user) {
  const stages = await PaymentStage.find({ owner, project: projectId, requestedOn: null, payment: null, readyOn: null, milestone }).lean();
  if (!stages.length) return false;
  const project = await Project.findById(projectId).select('name clientName bd').lean();
  await tellUsers(owner, [project.bd, ...(await bdManagers(owner))], {
    title: `Ask for the payment: ${project.name}`,
    message: `${stages.map((s) => s.title).join(', ')} is finished, so ${project.clientName || 'the client'} can be asked for the payment now.`,
    link: linkTo(project),
  });
  stages.forEach((s) => stageEvent('ready', s, project, user));
  return true;
}

module.exports = { OTHER_DAYS, RULES, announceReady, byUrgency, keyOf, linkTo, stageEvent, stagesOf, viaInvoice, withStates };
