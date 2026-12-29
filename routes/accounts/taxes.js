// Tax and EOBI that was held back, the deposits, and the calendar of tax dates.
const express = require('express');
const Expense = require('../../models/Expense');
const TaxDate = require('../../models/TaxDate');
const TaxDeposit = require('../../models/TaxDeposit');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, pick, route } = require('../../utils/accounts/access');
const { readAccount, readDay } = require('../../utils/accounts/ledger');
const { assertOpen, monthName } = require('../../utils/accounts/periods');
const { TAX_DATES } = require('../../utils/accounts/rates');
const { LABELS, firstDues, nextDue, taxMonths } = require('../../utils/accounts/taxes');
const { addMonths, isDateKey, isMonthKey, todayKey } = require('../../utils/calendar');

const router = express.Router();
router.use(protect, accountsOnly);

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const from = addMonths(`${today.slice(0, 7)}-01`, -11).slice(0, 7);
  const [months, deposits, dates] = await Promise.all([
    taxMonths(owner, { from, to: today.slice(0, 7) }),
    TaxDeposit.find({ owner }).populate('account', 'name').populate('createdBy', 'name').sort('-paidOn').limit(200).lean(),
    TaxDate.find({ owner }).populate('done.by', 'name').sort('due').lean(),
  ]);
  const used = new Set(dates.map((d) => d.template));
  return { months, deposits, dates, templates: TAX_DATES.filter((t) => !used.has(t.key)).map((t) => ({ key: t.key, title: t.title, every: t.every, note: t.note || '', due: firstDues(t, today) })) };
}));

router.post('/deposits', route(async (req) => {
  const { kind, month } = req.body;
  if (!LABELS[kind] || !isMonthKey(month)) throw fail(400, 'Choose what it is and for which month.');
  const paidOn = readDay(req.body.paidOn);
  await assertOpen(req.companyOwnerId, paidOn);
  const owner = req.companyOwnerId;
  const deposit = new TaxDeposit({ ...pick(req.body, ['kind', 'month', 'amount', 'reference']), paidOn, owner, createdBy: req.user._id });
  const where = await readAccount(owner, req.body, 'PKR');
  await deposit.validate();
  const due = (await taxMonths(owner, { from: month, to: month })).find((r) => r.kind === kind);
  if (deposit.amount > (due?.left || 0) + 1) throw fail(400, due?.left ? `Only Rs ${due.left.toLocaleString('en-US')} is left for ${monthName(month)}. Enter a penalty as an expense.` : `Nothing is left to deposit for ${monthName(month)}.`);
  if (kind === 'vendor') {
    deposit.set(where);
  } else {
    // In the "salary" category, because it could give away a salary.
    const expense = await Expense.create({ owner, createdBy: req.user._id, title: `${LABELS[kind]}, ${monthName(month)}`, category: 'salary', amount: deposit.amount, currency: 'PKR', date: new Date(paidOn), paidOn, status: 'paid', note: deposit.reference, origin: 'tax_deposit', ...where });
    deposit.expense = expense._id;
  }
  await deposit.save();
  return null;
}, 201));

router.delete('/deposits/:id', route(async (req) => {
  const deposit = await TaxDeposit.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!deposit) throw fail(404, 'Deposit not found.');
  await assertOpen(req.companyOwnerId, deposit.paidOn);
  if (deposit.expense) await Expense.deleteOne({ _id: deposit.expense, owner: req.companyOwnerId });
  await deposit.deleteOne();
  return null;
}));

router.post('/dates', route(async (req) => {
  const owner = req.companyOwnerId;
  const template = TAX_DATES.find((t) => t.key === req.body.template);
  if (template) {
    if (await TaxDate.exists({ owner, template: template.key })) throw fail(409, 'This is already on the calendar.');
    await TaxDate.create(firstDues(template).map((due) => ({ owner, title: template.title, every: template.every, note: template.note || '', template: template.key, due, day: Number(due.slice(8)) })));
    return null;
  }
  if (!isDateKey(req.body.due)) throw fail(400, 'Choose the date.');
  await TaxDate.create({ ...pick(req.body, ['title', 'every', 'due', 'note']), day: Number(req.body.due.slice(8)), owner });
  return null;
}, 201));

const find = async (req) => {
  const date = await TaxDate.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!date) throw fail(404, 'Date not found.');
  return date;
};

router.patch('/dates/:id', route(async (req) => {
  const date = await find(req);
  if (req.body.due !== undefined && !isDateKey(req.body.due)) throw fail(400, 'Choose the date.');
  date.set(pick(req.body, ['title', 'every', 'due', 'note']));
  if (date.isModified('due')) date.day = Number(date.due.slice(8));
  await date.save();
  return null;
}));

// Marks this date as done and moves on to the next one.
router.post('/dates/:id/done', route(async (req) => {
  const date = await find(req);
  if (date.finished || req.body.due !== date.due) throw fail(409, 'This date has just changed. Refresh and look again.');
  const on = readDay(req.body.on);
  const done = { due: date.due, on, reference: String(req.body.reference || '').trim().slice(0, 80), by: req.user._id };
  const updated = await TaxDate.updateOne({ _id: date._id, due: date.due, finished: false }, { $push: { done }, $set: date.every === 'once' ? { finished: true } : { due: nextDue(date) } });
  if (!updated.modifiedCount) throw fail(409, 'This date has just changed. Refresh and look again.');
  return null;
}));

router.delete('/dates/:id', route(async (req) => {
  await (await find(req)).deleteOne();
  return null;
}));

module.exports = router;
