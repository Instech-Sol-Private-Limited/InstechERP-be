// The money in the bank for the next six months, from what is already agreed: payments clients still make, bills,
// salaries, loans and tax. New work is never assumed. All amounts are in PKR.
const AccountsSetting = require('../../models/AccountsSetting');
const Employee = require('../../models/Employee');
const Expense = require('../../models/Expense');
const Journey = require('../../models/Journey');
const Payroll = require('../../models/Payroll');
const Settlement = require('../../models/Settlement');
const StaffLoan = require('../../models/StaffLoan');
const { borrowedOf } = require('../accounts/borrowing');
const { monthResult } = require('../accounts/closing');
const { balances, unassigned } = require('../accounts/ledger');
const { previousMonths } = require('../accounts/metrics');
const { lastDayOf } = require('../accounts/pay');
const { monthName } = require('../accounts/periods');
const { taxMonths } = require('../accounts/taxes');
const { addMonths, todayKey } = require('../calendar');
const { convert } = require('../currency');
const { receivables } = require('./receivables');

const MONTHS = 6;
const sum = (list, of) => list.reduce((s, x) => s + of(x), 0);
const mean = (list) => (list.length ? sum(list, (n) => n) / list.length : 0);
const plusMonths = (month, n) => addMonths(`${month}-01`, n).slice(0, 7);

// What a normal month costs: salaries on record, and the average of the other spending. Loans and one-time tax stay out.
async function normalMonth(owner, results) {
  const people = await Employee.find({ owner, status: 'active' }).select('basicSalary dateOfJoining').lean();
  const other = (r) => sum(Object.entries(r.byCategory).filter(([c]) => !['salary', 'interest'].includes(c)), ([, n]) => n);
  const used = results.filter((r) => r.expenses || r.income || r.payroll);
  return { people, salaries: sum(people, (p) => p.basicSalary || 0), other: Math.max(Math.round(mean(used.map(other))), 0), income: Math.round(mean(used.map((r) => r.income))) };
}

async function cashAhead(owner) {
  const today = todayKey();
  const month = today.slice(0, 7);
  const until = lastDayOf(plusMonths(month, MONTHS - 1));
  const [held, loose, results, now, setting] = await Promise.all([
    balances(owner), unassigned(owner), Promise.all(previousMonths(3).map((m) => monthResult(owner, m))), monthResult(owner, month), AccountsSetting.findOne({ owner }).select('payday').lean(),
  ]);
  const payday = setting?.payday || 5;
  const pkr = (amount, currency) => convert(amount || 0, currency || 'PKR', 'PKR', held.rate);
  const [normal, { rows: due }, bills, payrolls, leaving, taxes, loans, settlements, staffLoans] = await Promise.all([
    normalMonth(owner, results),
    receivables(owner, held.rate),
    Expense.find({ owner, status: 'pending', category: { $ne: 'salary' }, 'approval.status': { $ne: 'rejected' } }).select('title vendor amount currency dueDate date').lean(),
    Payroll.find({ owner, month: { $gte: plusMonths(month, -3) } }).select('month netSalary tax eobi eobiEmployer currency status').lean(),
    Journey.find({ owner, kind: 'offboarding', status: 'active' }).select('employee date').lean(),
    taxMonths(owner, { from: plusMonths(month, -12), to: month }),
    borrowedOf(owner),
    Settlement.find({ owner, status: 'approved' }).select('employeeName net').lean(),
    StaffLoan.find({ owner, status: 'approved' }).select('employeeName amount').lean(),
  ]);

  const events = [];
  const add = (kind, day, name, amount, more = {}) => {
    const on = day < today ? today : day;
    if (Math.abs(amount) >= 1 && on <= until) events.push({ kind, day: on, name, amount: Math.round(amount), ...more });
  };
  due.filter((r) => r.day).forEach((r) => add('client', r.day, r.project, r.amount, { client: r.client, what: r.what, late: r.late, state: r.state, href: r.href }));
  const billDay = (b) => b.dueDate || b.date.toISOString().slice(0, 10);
  bills.forEach((b) => add('bill', billDay(b), b.title, -pkr(b.amount, b.currency), { what: b.vendor, late: billDay(b) < today, href: '/accounts?tab=bills' }));

  // Salaries: what is prepared and not paid, then what is on record for everybody who will be here.
  const gaps = [];
  const paydayOf = (m) => `${plusMonths(m, 1)}-${String(payday).padStart(2, '0')}`;
  for (let i = -3; i < MONTHS; i += 1) {
    const m = plusMonths(month, i);
    const rows = payrolls.filter((p) => p.month === m);
    if (rows.length) {
      const open = rows.filter((p) => p.status !== 'paid');
      add('salaries', paydayOf(m), `Salaries for ${monthName(m)}`, -sum(open, (p) => pkr((p.netSalary || 0) + (p.tax || 0) + (p.eobi || 0) + (p.eobiEmployer || 0), p.currency)), { late: paydayOf(m) < today, href: '/hr?tab=payroll' });
    } else if (paydayOf(m) >= today) {
      const here = normal.people.filter((p) => (!p.dateOfJoining || p.dateOfJoining.toISOString().slice(0, 7) <= m) && !leaving.some((j) => String(j.employee) === String(p._id) && j.date && j.date.slice(0, 7) < m));
      add('salaries', paydayOf(m), `Salaries for ${monthName(m)}`, -sum(here, (p) => p.basicSalary || 0), { what: `${here.length} ${here.length === 1 ? 'person' : 'people'}, as on record`, href: '/hr?tab=payroll' });
    } else if (i === -1 && normal.salaries) {
      gaps.push({ text: `No salaries are entered for ${monthName(m)}. If they are not paid yet, there is less money than shown here`, href: '/hr?tab=payroll' });
    }
  }
  taxes.filter((t) => t.left >= 1).forEach((t) => add('tax', t.by, `${t.label}, ${monthName(t.month)}`, -t.left, { late: t.late, href: '/accounts?tab=taxes' }));
  loans.forEach((l) => l.coming.forEach((c) => add('loan', c.due, l.lender, -pkr(c.principal + c.interest, l.currency), { late: c.due < today, href: '/accounts?tab=loans&view=company' })));
  settlements.filter((s) => s.net > 0).forEach((s) => add('salaries', today, `Final settlement: ${s.employeeName}`, -s.net, { href: '/accounts?tab=settlements' }));
  staffLoans.forEach((l) => add('salaries', today, `Loan to ${l.employeeName}`, -l.amount, { href: '/accounts?tab=loans' }));

  // The usual spending that no bill has come for yet.
  const paidNow = sum(Object.entries(now.byCategory).filter(([c]) => !['salary', 'interest'].includes(c)), ([, n]) => n);
  for (let i = 0; i < MONTHS; i += 1) {
    const m = plusMonths(month, i);
    const known = sum(events.filter((e) => e.kind === 'bill' && e.day.startsWith(m)), (e) => -e.amount) + (i ? 0 : paidNow);
    add('usual', i ? `${m}-15` : lastDayOf(m), `Usual spending in ${monthName(m)}`, -Math.max(normal.other - known, 0), { what: 'Average of the last three months, less the bills that are already here', href: '/dashboard/expenses' });
  }

  if (!held.accounts.length) gaps.unshift({ text: 'No bank account or cash box has been added yet, so it starts from zero', href: '/accounts?tab=bank' });
  if (loose.length) gaps.push({ text: `${loose.length} ${loose.length === 1 ? 'payment is' : 'payments are'} not linked to a bank account, so the money you have now can be wrong`, href: '/accounts?tab=bank&view=unlinked' });
  const unpaidPeople = normal.people.filter((p) => !p.basicSalary).length;
  if (unpaidPeople) gaps.push({ text: `${unpaidPeople} active ${unpaidPeople === 1 ? 'employee has' : 'employees have'} no salary on record`, href: '/hr?tab=employees' });

  events.sort((a, b) => a.day.localeCompare(b.day) || b.amount - a.amount);
  return {
    today, until, rate: held.rate, payday,
    start: held.accounts.length ? Math.round(held.total) : null,
    normal: { salaries: Math.round(normal.salaries), other: normal.other, income: normal.income, people: normal.people.length },
    events,
    undated: due.filter((r) => !r.day).map(({ project, client, what, amount, state, href }) => ({ project, client, what, amount, state, href })),
    gaps,
    ...outlook(Math.round(held.total) || 0, events, today),
  };
}

// The balance at the end of every month, its lowest point, and the first day there is nothing left.
// The page does the same sums in lib/founder.js when somebody tries out a change.
function outlook(start, events, today) {
  let balance = start;
  let lowest = { day: today, balance: start };
  let emptyOn = start < 0 ? today : null;
  const days = [...new Set(events.map((e) => e.day))].sort();
  const months = {};
  for (const day of days) {
    const list = events.filter((e) => e.day === day);
    const row = (months[day.slice(0, 7)] ||= { month: day.slice(0, 7), in: 0, out: 0, end: 0 });
    list.forEach((e) => { row[e.amount > 0 ? 'in' : 'out'] += Math.abs(e.amount); });
    balance += sum(list, (e) => e.amount);
    row.end = balance;
    if (balance < lowest.balance) lowest = { day, balance };
    if (balance < 0 && !emptyOn) emptyOn = day;
  }
  return { months: Object.values(months), lowest, emptyOn };
}

module.exports = { cashAhead, normalMonth, outlook };
