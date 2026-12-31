// Final settlements for people who leave. Accounts prepares and pays them, the Operations Manager approves.
const express = require('express');
const Expense = require('../../models/Expense');
const Journey = require('../../models/Journey');
const PayAdjustment = require('../../models/PayAdjustment');
const Settlement = require('../../models/Settlement');
const StaffLoan = require('../../models/StaffLoan');
const { protect } = require('../../middleware/auth');
const { accountsOnly, checkDecider, fail, finalSay, pick, route, same } = require('../../utils/accounts/access');
const { readAccount, readDay } = require('../../utils/accounts/ledger');
const { loansOf } = require('../../utils/accounts/loans');
const { assertOpen } = require('../../utils/accounts/periods');
const { calculate, tickStep } = require('../../utils/accounts/settlement');
const { settingsFor } = require('../../utils/accounts/settings');
const { emitEvent } = require('../../utils/events');

const router = express.Router();
router.use(protect, accountsOnly);

const settlementEvent = (what, s, user) => emitEvent(`accounts.settlement.${what}`, { owner: s.owner, actor: user._id, employee: s.employee, record: { kind: 'settlement', id: s._id, label: s.employeeName }, data: { lastDay: s.lastDay }, people: { preparer: s.preparedBy } });

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const settlements = await Settlement.find({ owner }).populate('preparedBy decidedBy', 'name').sort('-lastDay').lean();
  const journeys = await Journey.find({ owner, kind: 'offboarding', status: { $ne: 'cancelled' }, _id: { $nin: settlements.map((s) => s.journey) } }).select('employee date status exit.reason').populate('employee', 'employeeName designation department').sort('-date').lean();
  return { settlements, missing: journeys.filter((j) => j.employee) };
}));

const find = async (req, ...statuses) => {
  const settlement = await Settlement.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!settlement) throw fail(404, 'Settlement not found.');
  if (statuses.length && !statuses.includes(settlement.status)) throw fail(409, settlement.status === 'paid' ? 'This settlement is already paid.' : 'This settlement has just changed. Refresh and look again.');
  return settlement;
};
const notOwn = (req, employee) => { if (req.user.role !== 'superadmin' && same(req.user.employee, employee)) throw fail(403, 'Someone else has to prepare your own settlement.'); };
const load = async (req, id) => {
  const journey = await Journey.findOne({ _id: id, owner: req.companyOwnerId, kind: 'offboarding', status: { $ne: 'cancelled' } }).lean();
  if (!journey) throw fail(404, 'Start offboarding for this person first.');
  notOwn(req, journey.employee);
  return journey;
};

router.post('/', route(async (req) => {
  const journey = await load(req, req.body.journey);
  if (await Settlement.exists({ journey: journey._id })) throw fail(409, 'This person already has a final settlement.');
  const settlement = await Settlement.create({ ...(await calculate(journey, await settingsFor(req.companyOwnerId))), owner: req.companyOwnerId, journey: journey._id, preparedBy: req.user._id });
  return { _id: settlement._id };
}, 201));

// Works everything out again, for example after attendance or the last working day was corrected.
router.post('/:id/recalculate', route(async (req) => {
  const settlement = await find(req, 'draft');
  settlement.set(await calculate(await load(req, settlement.journey), await settingsFor(req.companyOwnerId)));
  await settlement.save();
  return null;
}));

router.patch('/:id', route(async (req) => {
  const settlement = await find(req, 'draft');
  notOwn(req, settlement.employee);
  if (Array.isArray(req.body.lines)) settlement.lines = req.body.lines.slice(0, 40).map((l) => pick(l, ['kind', 'side', 'label', 'detail', 'amount']));
  if (req.body.note !== undefined) settlement.note = req.body.note;
  await settlement.save();
  return null;
}));

router.delete('/:id', route(async (req) => {
  await (await find(req, 'draft')).deleteOne();
  return null;
}));

router.post('/:id/send', route(async (req) => {
  const settlement = await find(req, 'draft');
  notOwn(req, settlement.employee);
  if (!settlement.lines.length) throw fail(400, 'Add at least one line.');
  const journey = await load(req, settlement.journey);
  if (journey.date !== settlement.lastDay) throw fail(409, 'The last working day has changed. Work it out again first.');
  settlement.set({ status: 'waiting', preparedBy: req.user._id, comment: '' });
  await settlement.save();
  await tickStep(settlement.journey, 'prepare', req.user);
  settlementEvent('waiting', settlement, req.user);
  return null;
}));

router.post('/:id/answer', finalSay, route(async (req) => {
  const { decision } = req.body;
  const comment = String(req.body.comment || '').trim();
  if (!['approved', 'rejected'].includes(decision)) throw fail(400, 'Choose an answer.');
  if (decision === 'rejected' && !comment) throw fail(400, 'Say why, so they know what to change.');
  // An approved one can still be sent back until it is paid.
  const settlement = await find(req, ...(decision === 'approved' ? ['waiting'] : ['waiting', 'approved']));
  checkDecider(req.user, settlement.employee);
  settlement.set({ status: decision === 'approved' ? 'approved' : 'draft', comment, decidedBy: req.user._id, decidedAt: new Date() });
  await settlement.save();
  if (decision === 'approved') await tickStep(settlement.journey, 'approve', req.user);
  settlementEvent(decision, settlement, req.user);
  return null;
}));

router.post('/:id/pay', route(async (req) => {
  const settlement = await find(req, 'approved');
  const paidOn = readDay(req.body.paidOn, 'Choose when it was paid.');
  // Paid once: a correction can have gone onto a salary since this was worked out.
  if (await PayAdjustment.exists({ _id: { $in: settlement.adjustments }, payroll: { $ne: null } })) throw fail(409, 'A salary correction in this settlement has been added to a salary since. Send it back and work it out again.');
  await assertOpen(req.companyOwnerId, paidOn, settlement.lastDay);
  const where = await readAccount(req.companyOwnerId, req.body, 'PKR');
  const expense = settlement.net > 0 ? new Expense({ owner: req.companyOwnerId, createdBy: req.user._id, title: `Final settlement: ${settlement.employeeName}`.slice(0, 120), category: 'salary', amount: settlement.net, currency: 'PKR', date: new Date(paidOn), paidOn, status: 'paid', origin: 'settlement', ...where }) : null;
  const paid = await Settlement.findOneAndUpdate({ _id: settlement._id, status: 'approved' }, { $set: { status: 'paid', paidOn, expense: expense?._id || null } }, { new: true });
  if (!paid) throw fail(409, 'This settlement has just changed. Refresh and look again.');
  if (expense) await expense.save();

  // What was taken off for loans is credited to them, oldest first. If they still owe the company afterwards, that
  // part was not paid back, so it stays on the loan.
  let taken = Math.max(0, paid.lines.filter((l) => l.kind === 'loan' && l.side === 'take').reduce((s, l) => s + l.amount, 0) + Math.min(paid.net, 0));
  for (const loan of await loansOf(req.companyOwnerId, { employees: [paid.employee], planned: true })) {
    const part = Math.min(taken, loan.left);
    if (part > 0) await StaffLoan.updateOne({ _id: loan._id }, { $inc: { settled: part } });
    taken -= part;
  }
  await PayAdjustment.updateMany({ _id: { $in: paid.adjustments }, payroll: null }, { $set: { settlement: paid._id } });
  await tickStep(paid.journey, 'pay', req.user);
  settlementEvent('paid', paid, req.user);
  return null;
}));

module.exports = router;
