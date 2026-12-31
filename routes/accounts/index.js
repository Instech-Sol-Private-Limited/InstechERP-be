// The Accounts department: its settings, its figures, and what needs attention.
const express = require('express');
const AccountsSetting = require('../../models/AccountsSetting');
const CompanyLoan = require('../../models/CompanyLoan');
const BdMoney = require('../../models/BdMoney');
const Expense = require('../../models/Expense');
const Invoice = require('../../models/Invoice');
const StaffLoan = require('../../models/StaffLoan');
const Settlement = require('../../models/Settlement');
const Journey = require('../../models/Journey');
const AttendanceCorrection = require('../../models/AttendanceCorrection');
const DeskRequest = require('../../models/DeskRequest');
const PayrollRequest = require('../../models/PayrollRequest');
const TaxDate = require('../../models/TaxDate');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, pick, route } = require('../../utils/accounts/access');
const { SLABS, WITHHOLDING } = require('../../utils/accounts/rates');
const { accountsWaitingFor } = require('../../utils/accounts/waiting');
const { borrowedOf } = require('../../utils/accounts/borrowing');
const { balances, unassigned } = require('../../utils/accounts/ledger');
const { monthResult } = require('../../utils/accounts/closing');
const { withPayments } = require('../../utils/accounts/invoices');
const { FIGURES, accountsFigures, previousMonths, runway } = require('../../utils/accounts/metrics');
const { settingsFor } = require('../../utils/accounts/settings');
const { monthName } = require('../../utils/accounts/periods');
const { taxMonths } = require('../../utils/accounts/taxes');
const { convert } = require('../../utils/currency');
const { addDays, todayKey } = require('../../utils/calendar');

const router = express.Router();
router.use(protect, accountsOnly);

const CATEGORIES = [...Expense.schema.path('category').enumValues.filter((c) => c !== 'salary'), 'payroll'];
const FIELDS = ['salaryTax', 'taxSlabs', 'eobi', 'eobiWage', 'eobiEmployee', 'eobiEmployer', 'dayDivisor', 'payday', 'gratuity', 'gratuityDays', 'gratuityDivisor', 'leaveDays', 'noticeDays', 'company', 'invoicePrefix', 'invoiceDays', 'withholdTax', 'withholding'];

router.get('/settings', route(async (req) => ({ ...(await settingsFor(req.companyOwnerId)), categories: CATEGORIES, standard: { taxSlabs: SLABS, withholding: WITHHOLDING } })));

const readNumbers = (body, keys, name) => {
  const result = {};
  for (const key of keys) {
    const value = body?.[key];
    if (value === undefined || value === null || value === '') continue;
    if (!Number.isFinite(Number(value)) || Number(value) < 0) throw fail(400, `The ${name} for ${key.replaceAll('_', ' ')} is not possible.`);
    result[key] = Number(value);
  }
  return result;
};

router.patch('/settings', route(async (req) => {
  const settings = (await AccountsSetting.findOne({ owner: req.companyOwnerId })) || new AccountsSetting({ owner: req.companyOwnerId });
  const data = pick(req.body, FIELDS);
  if (data.taxSlabs) {
    if (!Array.isArray(data.taxSlabs) || !data.taxSlabs.length) throw fail(400, 'Keep at least one tax slab.');
    data.taxSlabs = data.taxSlabs.map((s) => ({ from: Number(s.from), fixed: Number(s.fixed), rate: Number(s.rate) })).sort((a, b) => a.from - b.from);
    if (new Set(data.taxSlabs.map((s) => s.from)).size !== data.taxSlabs.length) throw fail(400, 'Two tax slabs start at the same income.');
  }
  // Someone who prepares bills does not decide which of them need approval.
  if (req.body.billLimit !== undefined && Number(req.body.billLimit) !== settings.billLimit) {
    if (req.user.role === 'accountant') throw fail(403, 'Only the Operations Manager or the Super Admin can change the approval limit for bills.');
    data.billLimit = req.body.billLimit;
  }
  if (req.body.budget) data.budget = readNumbers(req.body.budget, CATEGORIES, 'budget');
  settings.set({ ...data, updatedBy: req.user._id });
  await settings.save();
  return null;
}));

router.get('/figures', route(async (req) => {
  const settings = await settingsFor(req.companyOwnerId);
  const { from, values } = await accountsFigures(req.companyOwnerId, settings);
  return {
    from,
    figures: FIGURES.map(({ target = null, ...f }) => {
      const [value, count] = values[f.key];
      const goal = settings.targets[f.key] ?? target;
      return { ...f, value, count, target: goal, met: value === null || goal === null ? null : f.better === 'lower' ? value <= goal : value >= goal };
    }),
  };
}));

router.put('/targets', route(async (req) => {
  const targets = readNumbers(req.body, FIGURES.map((f) => f.key), 'target');
  await AccountsSetting.findOneAndUpdate({ owner: req.companyOwnerId }, { $set: { targets } }, { upsert: true, setDefaultsOnInsert: true });
  return null;
}));

// How old what is owed is, in PKR.
const AGES = [['notDue', 'Not due yet'], ['to30', '1 to 30 days late'], ['to60', '31 to 60 days late'], ['over60', 'More than 60 days late']];
function byAge(list, today) {
  const sums = Object.fromEntries(AGES.map(([k]) => [k, 0]));
  for (const { due, amount } of list) {
    const late = due ? Math.round((new Date(today) - new Date(due)) / 86400000) : 0;
    sums[late <= 0 ? 'notDue' : late <= 30 ? 'to30' : late <= 60 ? 'to60' : 'over60'] += amount;
  }
  return AGES.map(([key, label]) => ({ key, label, amount: Math.round(sums[key]) }));
}

router.get('/overview', route(async (req) => {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const month = today.slice(0, 7);
  const [held, settings, sent, bills, result, lasts, loose, taxes, dates, waiting, settlements, leaving, loans] = await Promise.all([
    balances(owner),
    settingsFor(owner),
    Invoice.find({ owner, status: 'sent' }).lean(),
    Expense.find({ owner, status: 'pending' }).select('title vendor amount currency dueDate approval').lean(),
    monthResult(owner, month),
    runway(owner),
    unassigned(owner),
    taxMonths(owner, { from: previousMonths(12)[11], to: month }),
    TaxDate.find({ owner, finished: false, due: { $lte: addDays(today, 7) } }).sort('due').lean(),
    accountsWaitingFor(req.user, owner),
    Settlement.find({ owner, status: { $in: ['draft', 'approved'] } }).select('employeeName status comment').lean(),
    Journey.find({ owner, kind: 'offboarding', status: 'active', date: { $lte: addDays(today, 14) } }).populate('employee', 'employeeName').lean(),
    StaffLoan.find({ owner, status: 'approved' }).select('employeeName kind').lean(),
  ]);
  const pkr = (amount, currency) => convert(amount, currency || 'PKR', 'PKR', held.rate);
  const open = (await withPayments(owner, sent)).filter((i) => i.left > 0);
  const made = new Set((await Settlement.find({ owner, journey: { $in: leaving.map((j) => j._id) } }).distinct('journey')).map(String));

  const items = [];
  const push = (title, detail, href, late = false, day = null) => items.push({ title, detail, day, href, late });
  waiting.forEach((w) => push(w.title, w.by ? `Prepared by ${w.by}, waiting for your answer` : 'Waiting for your answer', w.href));
  open.filter((i) => i.state === 'overdue').forEach((i) => push(`${i.number}: ${i.clientName} is late`, `${i.currency} ${i.left.toLocaleString('en-US')} left`, `/accounts?tab=invoices&open=${i._id}`, true, i.dueDate));
  bills.filter((b) => b.approval?.status === 'rejected').forEach((b) => push(`Bill not approved: ${b.title}`, b.approval.comment, '/accounts?tab=bills'));
  bills.filter((b) => b.dueDate && b.dueDate <= addDays(today, 7) && b.approval?.status !== 'rejected').forEach((b) => push(`Bill to pay: ${b.title}`, b.vendor || '', '/accounts?tab=bills', b.dueDate < today, b.dueDate));
  dates.forEach((d) => push(d.title, '', '/accounts?tab=taxes', d.due < today, d.due));
  taxes.filter((t) => t.late).forEach((t) => push(`${t.label}, ${monthName(t.month)}: not deposited`, `Rs ${t.left.toLocaleString('en-US')}`, '/accounts?tab=taxes', true, t.by));
  settlements.forEach((s) => push(`Final settlement of ${s.employeeName}`, s.status === 'approved' ? 'Approved, ready to pay' : s.comment ? `Sent back: ${s.comment}` : 'Still a draft', `/accounts?tab=settlements&open=${s._id}`));
  leaving.filter((j) => j.employee && !made.has(String(j._id))).forEach((j) => push(`${j.employee.employeeName} needs a final settlement`, 'Last working day', '/accounts?tab=settlements', j.date < today, j.date));
  loans.forEach((l) => push(`Pay out the ${l.kind} for ${l.employeeName}`, 'Approved', '/accounts?tab=loans'));
  if (loose.length) push(`${loose.length} ${loose.length === 1 ? 'record is' : 'records are'} not linked to a bank account`, 'Say which account the money went through', '/accounts?tab=bank&view=unlinked');

  const [borrowed, agreed, asks, questions, corrected, connects] = await Promise.all([
    borrowedOf(owner),
    CompanyLoan.find({ owner, status: 'approved' }).select('lender').lean(),
    DeskRequest.find({ owner, desk: 'accounts', $or: [{ status: 'with_staff' }, { status: 'with_employee', dueDate: { $nin: ['', null], $lt: today } }] }).populate('employee', 'employeeName').lean(),
    PayrollRequest.find({ owner, status: 'pending', stage: 'accounts' }).populate('employee', 'employeeName').lean(),
    AttendanceCorrection.countDocuments({ owner, status: 'approved', 'pay.state': 'waiting' }),
    BdMoney.find({ owner, kind: 'connects', status: 'sent' }).populate('by', 'name').sort('day').lean(),
  ]);
  borrowed.filter((l) => l.dueOn && l.dueOn <= addDays(today, 7)).forEach((l) => push(`Loan payment to ${l.lender}`, l.plan === 'once' ? 'The whole loan is due' : `${l.currency} ${Math.min(l.instalment, l.left + (l.coming[0]?.interest || 0)).toLocaleString('en-US')}`, '/accounts?tab=loans&view=company', l.late, l.dueOn));
  agreed.forEach((l) => push(`Loan from ${l.lender} is approved`, 'Say when the money comes in', '/accounts?tab=loans&view=company'));
  connects.forEach((c) => push(`Connects to log: ${c.profile}`, `$${c.amount}${c.card ? ` from ${c.card}` : ''}, bought by ${c.by?.name || 'BD'}`, '/accounts?tab=connects', c.day < addDays(today, -3), c.day));
  asks.filter((r) => r.employee).forEach((r) => push(`${r.employee.employeeName}: ${r.title}`, r.status === 'with_staff' ? 'Waiting for Accounts' : 'They have not answered yet', '/accounts?tab=asks', r.status === 'with_employee'));
  questions.filter((r) => r.employee).forEach((r) => push(`${r.employee.employeeName} asks about the ${monthName(r.month)} salary`, 'Check it and answer', '/dashboard/approvals'));
  if (corrected) push(`${corrected} corrected attendance ${corrected === 1 ? 'day' : 'days'} may change a salary that was already made`, 'Add the money to the next salary, or say nothing is owed', '/hr?tab=corrections');

  const spent = { ...result.byCategory, payroll: result.payroll };
  return {
    today,
    month,
    accounts: held.accounts.filter((a) => !a.archived).map(({ _id, name, kind, currency, balance }) => ({ _id, name, kind, currency, balance })),
    cash: held.accounts.length ? Math.round(held.total) : null,
    runway: lasts,
    toReceive: byAge(open.map((i) => ({ due: i.dueDate, amount: pkr(i.left, i.currency) })), today),
    toPay: byAge(bills.map((b) => ({ due: b.dueDate, amount: pkr(b.amount, b.currency) })), today),
    result: { income: result.income, expenses: result.expenses, payroll: result.payroll, profit: result.profit },
    budget: Object.entries(settings.budget || {}).filter(([, limit]) => limit > 0).map(([category, limit]) => ({ category, limit, spent: Math.round(spent[category] || 0) })).sort((a, b) => b.spent / b.limit - a.spent / a.limit),
    items: items.sort((a, b) => b.late - a.late),
  };
}));

module.exports = router;
