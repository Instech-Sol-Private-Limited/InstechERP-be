// Bank accounts, wallets and cash boxes: what went through them, and whether they match the statement.
const express = require('express');
const BankStatement = require('../../models/BankStatement');
const Expense = require('../../models/Expense');
const MoneyAccount = require('../../models/MoneyAccount');
const MoneyTransfer = require('../../models/MoneyTransfer');
const Payment = require('../../models/Payment');
const Payroll = require('../../models/Payroll');
const TaxDeposit = require('../../models/TaxDeposit');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, pick, route } = require('../../utils/accounts/access');
const { bankAt, checkedAt } = require('../../utils/accounts/statements');
const { balanceOf, balances, cents, membersOf, movements, readAccount, readDay, unassigned } = require('../../utils/accounts/ledger');
const { lastDayOf } = require('../../utils/accounts/pay');
const { assertOpen } = require('../../utils/accounts/periods');
const { addDays, isDateKey, isMonthKey, todayKey } = require('../../utils/calendar');
const { getCurrencySetting } = require('../../utils/currency');

const router = express.Router();
router.use(protect, accountsOnly);

const find = async (req, id = req.params.id) => {
  const account = await MoneyAccount.findOne({ _id: id, owner: req.companyOwnerId });
  if (!account) throw fail(404, 'Account not found.');
  return account;
};

router.get('/', route(async (req) => {
  const { accounts, total } = await balances(req.companyOwnerId);
  // How far the statements of the bank are in, and whether that covers last month.
  const checked = await checkedAt(req.companyOwnerId, addDays(`${todayKey().slice(0, 7)}-01`, -1));
  accounts.forEach((a) => { const c = checked.find((x) => String(x._id) === String(a._id)); a.statement = c ? { until: c.until, covered: c.balance !== null } : null; });
  return { accounts, total, unlinked: await unassigned(req.companyOwnerId) };
}));

// Only names, for the "paid from" lists on other pages.
router.get('/names', route(async (req) => MoneyAccount.find({ owner: req.companyOwnerId, archived: false }).select('name currency').sort('createdAt').lean()));

const FIELDS = ['name', 'kind', 'currency', 'openingBalance', 'openingDate'];
router.post('/', route(async (req) => {
  if (!isDateKey(req.body.openingDate)) throw fail(400, 'Choose from which day you want to use it.');
  await assertOpen(req.companyOwnerId, req.body.openingDate);
  const account = await MoneyAccount.create({ ...pick(req.body, FIELDS), owner: req.companyOwnerId });
  return { _id: account._id };
}, 201));

const isUsed = async (account) => (await Promise.all([Payment, Expense, Payroll, TaxDeposit].map((M) => M.exists({ account: account._id })).concat(BankStatement.exists({ account: account._id }), MoneyTransfer.exists({ $or: [{ from: account._id }, { to: account._id }] })))).some(Boolean);

router.patch('/:id', route(async (req) => {
  const account = await find(req);
  const data = pick(req.body, [...FIELDS, 'archived']);
  if (data.openingDate !== undefined && !isDateKey(data.openingDate)) throw fail(400, 'Choose from which day you want to use it.');
  const before = account.openingDate;
  account.set(data);
  if (account.isModified('currency') && (await isUsed(account))) throw fail(409, 'The currency cannot change, because this account has already been used.');
  if (account.isModified('openingBalance') || account.isModified('openingDate')) await assertOpen(req.companyOwnerId, before, account.openingDate);
  await account.save();
  return null;
}));

router.delete('/:id', route(async (req) => {
  const account = await find(req);
  if (await isUsed(account)) throw fail(409, 'This account has been used, so it cannot be deleted. Hide it instead.');
  await account.deleteOne();
  return null;
}));

// One month of an account, with the balance before and after it.
router.get('/:id/month/:month', route(async (req) => {
  const { month } = req.params;
  if (!isMonthKey(month)) throw fail(400, 'Choose a month.');
  const account = (await find(req)).toObject();
  const { usdToPkrRate } = await getCurrencySetting(req.companyOwnerId);
  const rows = await movements(req.companyOwnerId, account, usdToPkrRate, { until: lastDayOf(month) });
  const inMonth = rows.filter((r) => r.day >= `${month}-01`);
  const end = balanceOf(account, rows);
  return { account, rows: inMonth, start: cents(end - inMonth.reduce((s, r) => s + r.amount, 0)), end, check: account.checks.find((c) => c.month === month) || null, bank: await bankAt(account._id, lastDayOf(month)) };
}));

router.put('/:id/check/:month', route(async (req) => {
  const { month } = req.params;
  const balance = Number(req.body.balance);
  if (!isMonthKey(month) || req.body.balance === '' || req.body.balance === null || !Number.isFinite(balance)) throw fail(400, 'Enter the balance on the statement.');
  await assertOpen(req.companyOwnerId, month);
  const account = await find(req);
  account.checks = [...account.checks.filter((c) => c.month !== month), { month, balance, note: req.body.note, at: new Date(), by: req.user._id }];
  await account.save();
  return null;
}));

// Money between accounts, or a correction (`from` or `to` alone) such as a bank charge that was found later.
router.post('/transfers', route(async (req) => {
  const { from, to } = req.body;
  const date = readDay(req.body.date);
  if (!from && !to) throw fail(400, 'Choose an account.');
  if (from && from === to) throw fail(400, 'Choose two different accounts.');
  const [source, target] = [from && (await find(req, from)), to && (await find(req, to))];
  const out = Number(req.body.amountOut || 0);
  const into = Number(source && target && source.currency === target.currency ? out : req.body.amountIn || 0);
  if ((source && !(out > 0)) || (target && !(into > 0))) throw fail(400, 'Enter the amount.');
  if (!(source && target) && !String(req.body.note || '').trim()) throw fail(400, 'Say what the correction is for.');
  for (const account of [source, target].filter(Boolean)) if (date < account.openingDate) throw fail(400, `${account.name} is only used from ${account.openingDate}.`);
  await assertOpen(req.companyOwnerId, date);
  const transfer = await MoneyTransfer.create({ owner: req.companyOwnerId, createdBy: req.user._id, date, from: source?._id || null, to: target?._id || null, amountOut: source ? out : 0, amountIn: target ? into : 0, note: req.body.note });
  return { _id: transfer._id };
}, 201));

router.delete('/transfers/:id', route(async (req) => {
  const transfer = await MoneyTransfer.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!transfer) throw fail(404, 'Transfer not found.');
  if (transfer.purpose) throw fail(409, transfer.purpose === 'loan' ? 'This belongs to a company loan. Change it there.' : 'This is owner money. Change it on the balance sheet page.');
  await assertOpen(req.companyOwnerId, transfer.date);
  await transfer.deleteOne();
  return null;
}));

// Says through which account something went. `records` are [{ kind, id }]; `account: null` takes the link away.
const SOURCES = {
  payment: [Payment, async (req) => ({ user: { $in: await membersOf(req.companyOwnerId) }, status: 'received' }), 'USD', (r) => r.date],
  expense: [Expense, async (req) => ({ owner: req.companyOwnerId, status: 'paid' }), 'PKR', (r) => r.paidOn || r.date],
  salary: [Payroll, async (req) => ({ owner: req.companyOwnerId, status: 'paid' }), 'PKR', (r) => r.paidDate || r.month],
  deposit: [TaxDeposit, async (req) => ({ owner: req.companyOwnerId }), 'PKR', (r) => r.paidOn],
};
router.post('/link', route(async (req) => {
  const list = Array.isArray(req.body.records) ? req.body.records.slice(0, 500) : [];
  if (!list.length) throw fail(400, 'Choose at least one record.');
  const work = [];
  for (const { kind, id } of list) {
    if (!Object.hasOwn(SOURCES, kind)) throw fail(400, 'This record has no account.');
    const [Model, scope, fallback, dayOf] = SOURCES[kind];
    const record = await Model.findOne({ _id: id, ...(await scope(req)) }).lean();
    if (!record) throw fail(404, 'One of the records no longer exists. Refresh and look again.');
    await assertOpen(req.companyOwnerId, dayOf(record));
    const currency = kind === 'deposit' ? 'PKR' : record.currency || fallback;
    // Several at once can only go to an account in their own currency, because each needs its own amount.
    work.push([Model, record._id, await readAccount(req.companyOwnerId, { account: req.body.account, accountAmount: list.length === 1 ? req.body.accountAmount : null }, currency)]);
  }
  for (const [Model, id, where] of work) await Model.updateOne({ _id: id }, { $set: where });
  return null;
}));

module.exports = router;
