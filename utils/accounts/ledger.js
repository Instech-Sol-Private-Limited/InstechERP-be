// What went in and out of every bank account, wallet and cash box. It is read from the payments, expenses,
// salaries, deposits and transfers themselves, so correcting one of those corrects the balance too.
const Expense = require('../../models/Expense');
const MoneyAccount = require('../../models/MoneyAccount');
const MoneyTransfer = require('../../models/MoneyTransfer');
const Payment = require('../../models/Payment');
const Payroll = require('../../models/Payroll');
const TaxDeposit = require('../../models/TaxDeposit');
const User = require('../../models/User');
const { fail, same } = require('../hr/access');
const { convert, getCurrencySetting } = require('../currency');
const { isDateKey, todayKey } = require('../calendar');

const keyOf = (date) => new Date(date).toISOString().slice(0, 10);
const cents = (n) => Math.round(n * 100) / 100;
const membersOf = (owner) => User.find({ $or: [{ _id: owner }, { companyOwner: owner }, { createdBy: owner }] }).distinct('_id');

const paymentNet = (p) => p.netAmount ?? Math.max(p.amount - (p.feeAmount || 0) - (p.taxAmount || 0), 0);

// The name of money that went in or out of a single account.
const alone = (t, loan, owner) => (t.purpose === 'loan' ? `${loan}: ${t.borrowed?.lender || ''}` : t.purpose === 'owner' ? owner : 'Correction');

// Everything that moved money, newest first, whether or not its account is known.
// { kind, id, day, title, detail, amount (negative = out), currency, account, accountAmount }
async function records(owner, { from = '', account } = {}) {
  const since = from ? new Date(`${from}T00:00:00.000Z`) : null;
  const inAccount = account !== undefined ? { account } : {};
  const members = await membersOf(owner);
  const [payments, expenses, payrolls, deposits, transfers] = await Promise.all([
    Payment.find({ user: { $in: members }, status: 'received', ...inAccount, ...(since && { date: { $gte: since } }) }).populate('project', 'name clientName').lean(),
    Expense.find({ owner, status: 'paid', ...inAccount, ...(since && { $or: [{ paidOn: { $gte: from } }, { paidOn: null, date: { $gte: since } }] }) }).populate('supplier', 'name').lean(),
    Payroll.find({ owner, status: 'paid', ...inAccount, ...(since && { paidDate: { $gte: since } }) }).select('employeeName month netSalary currency account accountAmount paidDate').lean(),
    TaxDeposit.find({ owner, kind: 'vendor', ...inAccount, ...(since && { paidOn: { $gte: from } }) }).lean(),
    account === null ? [] : MoneyTransfer.find({ owner, ...(account && { $or: [{ from: account }, { to: account }] }), ...(since && { date: { $gte: from } }) }).populate('from to', 'name').populate('borrowed', 'lender').lean(),
  ]);
  const base = (r) => ({ id: r._id, account: r.account || null, accountAmount: r.accountAmount ?? null });
  return [
    ...payments.map((p) => ({ ...base(p), kind: 'payment', day: keyOf(p.date), title: p.project?.name || 'Payment', detail: p.project?.clientName || p.note || '', amount: paymentNet(p), currency: p.currency || 'USD' })),
    ...expenses.map((e) => ({ ...base(e), kind: 'expense', day: e.paidOn || keyOf(e.date), title: e.title, detail: e.supplier?.name || e.vendor || '', amount: -(e.amount - (e.taxWithheld || 0)), currency: e.currency || 'PKR' })),
    ...payrolls.map((p) => ({ ...base(p), kind: 'salary', day: keyOf(p.paidDate || `${p.month}-01`), title: `Salary: ${p.employeeName}`, detail: p.month, amount: -p.netSalary, currency: p.currency || 'PKR' })),
    ...deposits.map((d) => ({ ...base(d), kind: 'deposit', day: d.paidOn, title: 'Tax held back from suppliers', detail: d.month, amount: -d.amount, currency: 'PKR' })),
    ...transfers.flatMap((t) => [
      t.from && { kind: t.purpose || 'transfer', id: t._id, day: t.date, title: t.to ? `To ${t.to.name}` : alone(t, 'Loan repaid', 'Taken out by the owner'), detail: t.note, amount: -t.amountOut, account: t.from._id, own: true },
      t.to && { kind: t.purpose || 'transfer', id: t._id, day: t.date, title: t.from ? `From ${t.from.name}` : alone(t, 'Loan received', 'Put in by the owner'), detail: t.note, amount: t.amountIn, account: t.to._id, own: true },
    ].filter((m) => m && (!account || same(m.account, account)))),
  ].filter((r) => r.amount).sort((a, b) => b.day.localeCompare(a.day));
}

// The amount in the account's own currency.
function inAccountCurrency(record, account, rate) {
  if (record.own || record.currency === account.currency) return record.amount;
  return Math.sign(record.amount) * (record.accountAmount ?? convert(Math.abs(record.amount), record.currency, account.currency, rate));
}

async function movements(owner, account, rate, { until } = {}) {
  const rows = await records(owner, { from: account.openingDate, account: account._id });
  return rows.filter((r) => !until || r.day <= until).map((r) => ({ ...r, amount: cents(inAccountCurrency(r, account, rate)), estimated: !r.own && r.currency !== account.currency && r.accountAmount === null }));
}

const balanceOf = (account, rows) => cents(rows.reduce((s, r) => s + r.amount, account.openingBalance || 0));

// Every account with its balance today, or at the end of `until`.
async function balances(owner, { until = todayKey() } = {}) {
  const [accounts, setting] = await Promise.all([MoneyAccount.find({ owner }).sort('createdAt').lean(), getCurrencySetting(owner)]);
  const rate = setting.usdToPkrRate;
  if (!accounts.length) return { accounts: [], rate, total: 0 };
  const all = await records(owner, { from: accounts.map((a) => a.openingDate).sort()[0] });
  const list = accounts.map((a) => {
    const rows = all.filter((r) => same(r.account, a) && r.day >= a.openingDate && r.day <= until).map((r) => ({ amount: inAccountCurrency(r, a, rate) }));
    const balance = a.openingDate > until ? 0 : balanceOf(a, rows);
    return { ...a, balance, balancePKR: convert(balance, a.currency, 'PKR', rate) };
  });
  return { accounts: list, rate, total: list.reduce((s, a) => s + a.balancePKR, 0) };
}

// Money that moved since the first account was opened, but nobody said through which account.
async function unassigned(owner) {
  const first = await MoneyAccount.findOne({ owner }).sort('openingDate').select('openingDate').lean();
  return first ? records(owner, { from: first.openingDate, account: null }) : [];
}

// Reads `account` and `accountAmount` from a request. The amount is only asked for when the currencies differ.
async function readAccount(owner, body, currency) {
  if (!body.account) return { account: null, accountAmount: null };
  const account = await MoneyAccount.findOne({ _id: body.account, owner, archived: false }).lean();
  if (!account) throw fail(404, 'Account not found.');
  if (account.currency === currency) return { account: account._id, accountAmount: null };
  const amount = Number(body.accountAmount);
  if (!(amount > 0)) throw fail(400, `Enter the amount in ${account.currency}, as it shows on the account.`);
  return { account: account._id, accountAmount: amount };
}

const readDay = (value, what = 'Choose the date.') => {
  if (!isDateKey(value)) throw fail(400, what);
  if (value > todayKey()) throw fail(400, 'The date cannot be in the future.');
  return value;
};

module.exports = { balanceOf, balances, cents, membersOf, movements, paymentNet, readAccount, readDay, unassigned };
