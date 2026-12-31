// Closing the books of a month. Accounts gets it ready, the Operations Manager closes it.
const express = require('express');
const MonthClose = require('../../models/MonthClose');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, finalSay, route } = require('../../utils/accounts/access');
const { MANUAL, closeChecks, monthResult } = require('../../utils/accounts/closing');
const { calculate } = require('../../utils/accounts/balanceSheet');
const { lastDayOf } = require('../../utils/accounts/pay');
const { monthName } = require('../../utils/accounts/periods');
const { settingsFor } = require('../../utils/accounts/settings');
const { addMonths, isMonthKey, todayKey } = require('../../utils/calendar');
const { emitEvent } = require('../../utils/events');

const router = express.Router();
router.use(protect, accountsOnly);

const readMonth = (req, _res, next) => next(isMonthKey(req.params.month) ? undefined : fail(400, 'Choose a month.'));
const closeOf = async (owner, month) => (await MonthClose.findOne({ owner, month })) || new MonthClose({ owner, month });
const closeEvent = (what, close, user) => emitEvent(`accounts.month.${what}`, { owner: close.owner, actor: user._id, record: { kind: 'month', id: close._id, label: monthName(close.month), link: `/accounts?tab=close&month=${close.month}` }, data: { month: close.month }, people: { preparer: close.sentBy } });

const ready = (checks, close) => checks.every((c) => c.ok || !c.must) && MANUAL.every((m) => close.ticks.some((t) => t.key === m.key));

router.get('/', route(async (req) => MonthClose.find({ owner: req.companyOwnerId, status: { $ne: 'open' } }).select('month status closedAt').sort('-month').lean()));

router.get('/:month', readMonth, route(async (req) => {
  const { month } = req.params;
  const owner = req.companyOwnerId;
  const [close, checks, result, before, settings] = await Promise.all([
    closeOf(owner, month).then((c) => c.populate('sentBy closedBy ticks.by', 'name')),
    closeChecks(owner, month),
    monthResult(owner, month),
    monthResult(owner, addMonths(`${month}-01`, -1).slice(0, 7)),
    settingsFor(owner),
  ]);
  // A question that was added after a month was closed is not asked about it.
  const manual = MANUAL.filter((m) => close.status !== 'closed' || close.ticks.some((t) => t.key === m.key)).map((m) => {
    const tick = close.ticks.find((t) => t.key === m.key);
    return { ...m, manual: true, must: true, ok: !!tick, by: tick?.by?.name || '', at: tick?.at || null };
  });
  const { status, sentBy, sentAt, closedBy, closedAt, comment } = close;
  return { month, status, sentBy, sentAt, closedBy, closedAt, comment, over: month < todayKey().slice(0, 7), checks: [...checks, ...manual], ready: ready(checks, close), result, before, budget: settings.budget };
}));

router.put('/:month/ticks/:key', readMonth, route(async (req) => {
  const close = await closeOf(req.companyOwnerId, req.params.month);
  if (close.status === 'closed') throw fail(409, 'This month is closed.');
  if (!MANUAL.some((m) => m.key === req.params.key)) throw fail(404, 'Not found.');
  close.ticks = [...close.ticks.filter((t) => t.key !== req.params.key), ...(req.body.done ? [{ key: req.params.key, at: new Date(), by: req.user._id }] : [])];
  await close.save();
  return null;
}));

async function checkReady(owner, close) {
  if (close.month >= todayKey().slice(0, 7)) throw fail(409, 'This month is not over yet.');
  if (!ready(await closeChecks(owner, close.month), close)) throw fail(409, 'Some things still have to be done before this month can be closed.');
}

router.post('/:month/send', readMonth, route(async (req) => {
  const close = await closeOf(req.companyOwnerId, req.params.month);
  if (close.status !== 'open') throw fail(409, 'This month has already been sent.');
  await checkReady(req.companyOwnerId, close);
  close.set({ status: 'waiting', sentBy: req.user._id, sentAt: new Date(), comment: '' });
  await close.save();
  closeEvent('waiting', close, req.user);
  return null;
}));

router.post('/:month/close', readMonth, finalSay, route(async (req) => {
  const close = await closeOf(req.companyOwnerId, req.params.month);
  if (close.status === 'closed') throw fail(409, 'This month is already closed.');
  await checkReady(req.companyOwnerId, close);
  const [{ income, expenses, payroll, profit }, sheet] = await Promise.all([monthResult(req.companyOwnerId, close.month), calculate(req.companyOwnerId, lastDayOf(close.month))]);
  close.set({ status: 'closed', closedBy: req.user._id, closedAt: new Date(), comment: '', result: { income, expenses, payroll, profit }, sheet });
  await close.save();
  closeEvent('closed', close, req.user);
  return null;
}));

// Sends a waiting month back, or opens a closed one again.
router.post('/:month/open', readMonth, finalSay, route(async (req) => {
  const comment = String(req.body.comment || '').trim();
  if (!comment) throw fail(400, 'Say why, so they know what to change.');
  const close = await closeOf(req.companyOwnerId, req.params.month);
  if (close.status === 'open') throw fail(409, 'This month is already open.');
  close.set({ status: 'open', comment, sheet: null });
  await close.save();
  closeEvent('opened', close, req.user);
  return null;
}));

module.exports = router;
