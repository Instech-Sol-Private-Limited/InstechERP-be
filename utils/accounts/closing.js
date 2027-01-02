// What has to be right before the books of a month are closed.
const Expense = require('../../models/Expense');
const Invoice = require('../../models/Invoice');
const MoneyAccount = require('../../models/MoneyAccount');
const Payment = require('../../models/Payment');
const Payroll = require('../../models/Payroll');
const PayrollRun = require('../../models/PayrollRun');
const { convert, getCurrencySetting } = require('../currency');
const { balances, membersOf, paymentNet, unassigned } = require('./ledger');
const { withPayments } = require('./invoices');
const { secondLooks } = require('./looks');
const { lastDayOf } = require('./pay');
const { checkedAt } = require('./statements');
const { taxMonths } = require('./taxes');
const { borrowedOf } = require('./borrowing');

// Things only a person can confirm.
const MANUAL = [
  { key: 'receipts', label: 'Every expense has its receipt or bill' },
  { key: 'accruals', label: 'Bills that belong to this month but have not arrived yet are entered' },
  { key: 'review', label: 'Income and spending are compared with last month and the budget, and big differences are explained' },
  { key: 'balance', label: 'The balance sheet looks right, and company loans match what the lenders say', href: '/accounts?tab=balance' },
];

const range = (month) => ({ $gte: new Date(`${month}-01T00:00:00.000Z`), $lte: new Date(`${lastDayOf(month)}T23:59:59.999Z`) });

// Counted like the Reports page: received payments after fees, paid expenses, and paid salaries.
async function monthResult(owner, month) {
  const [setting, members] = await Promise.all([getCurrencySetting(owner), membersOf(owner)]);
  const pkr = (amount, currency) => convert(amount, currency, 'PKR', setting.usdToPkrRate);
  const [payments, expenses, payrolls] = await Promise.all([
    Payment.find({ user: { $in: members }, status: 'received', date: range(month) }).lean(),
    Expense.find({ owner, status: 'paid', date: range(month) }).select('category amount currency').lean(),
    Payroll.find({ owner, status: 'paid', month }).select('netSalary currency').lean(),
  ]);
  const byCategory = {};
  expenses.forEach((e) => { byCategory[e.category] = (byCategory[e.category] || 0) + pkr(e.amount, e.currency || 'PKR'); });
  const result = {
    income: Math.round(payments.reduce((s, p) => s + pkr(paymentNet(p), p.currency || 'USD'), 0)),
    expenses: Math.round(Object.values(byCategory).reduce((s, n) => s + n, 0)),
    payroll: Math.round(payrolls.reduce((s, p) => s + pkr(p.netSalary, p.currency || 'PKR'), 0)),
  };
  return { ...result, profit: result.income - result.expenses - result.payroll, byCategory };
}

async function closeChecks(owner, month) {
  const end = lastDayOf(month);
  const [run, salaries, accounts, held, loose, drafts, bills, sent, taxes, borrowed, statements, looks] = await Promise.all([
    PayrollRun.findOne({ owner, month, status: { $ne: 'rejected' } }).select('status').lean(),
    Payroll.find({ owner, month }).select('status').lean(),
    MoneyAccount.find({ owner, archived: false, openingDate: { $lte: end } }).lean(),
    balances(owner, { until: end }),
    unassigned(owner),
    Invoice.countDocuments({ owner, status: 'draft', issueDate: { $gte: `${month}-01`, $lte: end } }),
    Expense.countDocuments({ owner, status: 'pending', dueDate: { $ne: null, $lte: end } }),
    Invoice.find({ owner, status: 'sent', dueDate: { $lte: end } }).lean(),
    taxMonths(owner, { from: month, to: month }),
    borrowedOf(owner),
    checkedAt(owner, end),
    secondLooks(owner, { until: end }),
  ]);
  const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const noAccount = loose.filter((r) => r.day.startsWith(month)).length;
  const unpaidSalaries = salaries.filter((s) => s.status !== 'paid').length;
  const matched = accounts.map((a) => {
    // What the uploaded statement says counts before what somebody typed in.
    const uploaded = statements.find((s) => String(s._id) === String(a._id) && s.balance !== null);
    const check = uploaded || a.checks.find((c) => c.month === month);
    const book = held.accounts.find((x) => String(x._id) === String(a._id)).balance;
    return { name: a.name, checked: !!check, off: check ? Math.round((check.balance - book) * 100) / 100 : null };
  });
  const wrong = matched.filter((m) => !m.checked || Math.abs(m.off) >= 1);
  const late = (await withPayments(owner, sent)).filter((i) => i.left > 0).length;
  const owed = taxes.filter((t) => t.left >= 1);
  const behind = borrowed.filter((l) => l.dueOn && l.dueOn <= end);

  const day = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const unfinished = statements.filter((s) => !s.covered || s.open).map((s) => `${s.name}: ${s.covered ? `${n(s.open, 'row')} still open` : s.until < end ? `uploaded until ${day(s.until)}` : 'a part of the month is missing'}`);

  // `must` blocks closing. The others are for a decision, not an error.
  return [
    { key: 'payroll', must: true, label: 'Salaries are approved and paid', ok: salaries.length > 0 && !unpaidSalaries && ['approved', 'paid'].includes(run?.status), detail: !salaries.length ? 'No salaries for this month' : unpaidSalaries ? `${n(unpaidSalaries, 'salary', 'salaries')} not paid` : run ? `Salary sheet: ${run.status.replaceAll('_', ' ')}` : 'The salary sheet was never sent for approval', href: '/hr?tab=payroll' },
    { key: 'accounts', must: true, label: 'All money is linked to a bank account or cash box', ok: accounts.length > 0 && !noAccount, detail: !accounts.length ? 'No bank account has been added yet' : noAccount ? `${n(noAccount, 'record')} without an account` : 'Everything is linked', href: '/accounts?tab=bank' },
    { key: 'bank', must: true, label: 'Balances match the bank statements', ok: accounts.length > 0 && !wrong.length, detail: !accounts.length ? 'No bank account has been added yet' : wrong.length ? wrong.map((m) => `${m.name}: ${m.checked ? 'does not match' : 'not checked'}`).join(', ') : `${n(matched.length, 'account')} checked`, href: '/accounts?tab=bank' },
    { key: 'drafts', must: true, label: "This month's invoices are sent", ok: !drafts, detail: drafts ? `${n(drafts, 'invoice is', 'invoices are')} still a draft` : 'No drafts left', href: '/accounts?tab=invoices' },
    ...(statements.length ? [{ key: 'statements', must: false, label: 'Every row of the bank statements is explained', ok: !unfinished.length, detail: unfinished.length ? unfinished.join(', ') : 'Checked until the last day of the month', href: '/accounts?tab=bank' }] : []),
    { key: 'looks', must: false, label: 'Unusual bills and expenses are looked at', ok: !looks.length, detail: looks.length ? `${n(looks.length, 'bill or expense is', 'bills and expenses are')} worth a second look` : 'Nothing stands out', href: '/accounts?tab=bills&view=looks' },
    { key: 'taxes', must: false, label: 'Tax and EOBI held back this month are deposited', ok: !owed.length, detail: owed.length ? `Rs ${Math.round(owed.reduce((s, t) => s + t.left, 0)).toLocaleString('en-US')} still to deposit` : 'Nothing left to deposit', href: '/accounts?tab=taxes' },
    { key: 'invoices', must: false, label: 'Late invoices are followed up', ok: !late, detail: late ? `${n(late, 'invoice is', 'invoices are')} past the due date` : 'No late invoices', href: '/accounts?tab=invoices' },
    { key: 'bills', must: false, label: 'Bills due this month are paid', ok: !bills, detail: bills ? `${n(bills, 'bill')} still to pay` : 'No bills left', href: '/accounts?tab=bills' },
    ...(borrowed.length ? [{ key: 'loans', must: false, label: 'Payments due on company loans are made', ok: !behind.length, detail: behind.length ? `Still to pay: ${behind.map((l) => l.lender).join(', ')}` : 'Nothing is behind', href: '/accounts?tab=loans&view=company' }] : []),
  ];
}

module.exports = { MANUAL, closeChecks, monthResult };
