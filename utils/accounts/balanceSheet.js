// What the company owns, what it owes, and what is left for the owners, at the end of a day. Every line is read
// from the records themselves, so nothing is entered twice. A closed month shows the copy that was kept.
const Expense = require('../../models/Expense');
const Invoice = require('../../models/Invoice');
const MonthClose = require('../../models/MonthClose');
const MoneyTransfer = require('../../models/MoneyTransfer');
const Payment = require('../../models/Payment');
const Payroll = require('../../models/Payroll');
const Settlement = require('../../models/Settlement');
const { addDays } = require('../calendar');
const { convert } = require('../currency');
const { assetsOn, boughtButMissing } = require('./assets');
const { borrowedOf } = require('./borrowing');
const { balances, unassigned } = require('./ledger');
const { loansOf } = require('./loans');
const { monthName } = require('./periods');
const { taxMonths } = require('./taxes');

const keyOf = (date) => new Date(date).toISOString().slice(0, 10);
const endOf = (day) => new Date(`${day}T23:59:59.999Z`);
const isMonthEnd = (day) => addDays(day, 1).endsWith('-01');
const monthEndBefore = (day) => addDays(`${day.slice(0, 7)}-01`, -1);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = (list, of = (x) => x.amount) => list.reduce((s, x) => s + of(x), 0);

async function unpaidInvoices(owner, on, pkr) {
  const invoices = await Invoice.find({ owner, status: 'sent', issueDate: { $lte: on } }).select('number clientName currency total dueDate').lean();
  const payments = await Payment.find({ invoice: { $in: invoices.map((i) => i._id) }, status: 'received', date: { $lte: endOf(on) } }).select('invoice amount currency').lean();
  return invoices.map((i) => {
    const paid = sum(payments.filter((p) => String(p.invoice) === String(i._id)), (p) => pkr(p.amount, p.currency || 'USD'));
    return { label: `${i.number}: ${i.clientName}`, detail: `Due ${i.dueDate}`, amount: pkr(i.total, i.currency) - paid };
  }).filter((r) => r.amount >= 1);
}

async function unpaidBills(owner, on, pkr) {
  const bills = await Expense.find({ owner, date: { $lte: endOf(on) }, $or: [{ status: 'pending' }, { status: 'paid', paidOn: { $gt: on } }] }).select('title vendor amount currency dueDate').sort('dueDate').lean();
  return bills.map((b) => ({ label: b.title, detail: [b.vendor, b.dueDate && `Due ${b.dueDate}`].filter(Boolean).join(', '), amount: pkr(b.amount, b.currency || 'PKR') }));
}

// A salary is owed from the end of its month until it is paid.
async function unpaidSalaries(owner, on, pkr) {
  const rows = await Payroll.find({ owner, month: { $lt: addDays(on, 1).slice(0, 7) }, $or: [{ status: { $ne: 'paid' } }, { paidDate: { $gt: endOf(on) } }] }).select('month netSalary currency').lean();
  return [...new Set(rows.map((r) => r.month))].sort().map((month) => {
    const mine = rows.filter((r) => r.month === month);
    return { label: `Salaries for ${monthName(month)}`, detail: count(mine.length, 'person', 'people'), amount: sum(mine, (r) => pkr(r.netSalary, r.currency || 'PKR')) };
  });
}

// Money taken off for a loan is added back, because that loan is still in full on the other side.
async function unpaidSettlements(owner, on) {
  const rows = await Settlement.find({ owner, lastDay: { $lte: on }, $or: [{ status: 'approved' }, { status: 'paid', paidOn: { $gt: on } }] }).select('employeeName lastDay net lines').lean();
  return rows.map((s) => ({ label: `Final settlement: ${s.employeeName}`, detail: `Last day ${s.lastDay}`, amount: s.net + sum(s.lines.filter((l) => l.kind === 'loan' && l.side === 'take')) }));
}

async function calculate(owner, on) {
  const held = await balances(owner, { until: on });
  const pkr = (amount, currency) => convert(amount, currency, 'PKR', held.rate);
  const [invoices, bills, salaries, settlements, staff, taxes, property, borrowed, ownerMoves] = await Promise.all([
    unpaidInvoices(owner, on, pkr),
    unpaidBills(owner, on, pkr),
    unpaidSalaries(owner, on, pkr),
    unpaidSettlements(owner, on),
    loansOf(owner, { until: on }),
    taxMonths(owner, { from: '2000-01', to: on.slice(0, 7), until: on }),
    assetsOn(owner, on),
    borrowedOf(owner, { until: on }),
    MoneyTransfer.find({ owner, purpose: 'owner', date: { $lte: on } }).populate('from to', 'currency').lean(),
  ]);

  const line = (key, label, group, href, rows) => {
    const list = rows.map((r) => ({ ...r, amount: Math.round(r.amount) })).filter((r) => r.amount);
    return { key, label, group, href, amount: sum(list), rows: list };
  };
  const cash = held.accounts.filter((a) => a.openingDate <= on).map((a) => ({ label: a.name, detail: a.currency === 'PKR' ? '' : `${a.currency} ${a.balance.toLocaleString('en-US')}`, amount: a.balancePKR }));
  const thing = (a) => ({ label: a.name, detail: a.months ? `Cost Rs ${a.amount.toLocaleString('en-US')}` : '', amount: a.worth });
  const loan = (part) => (l) => ({ label: l.lender, detail: l.currency === 'PKR' ? '' : `${l.currency} ${part(l).toLocaleString('en-US')}`, amount: pkr(part(l), l.currency) });

  const assets = [
    line('cash', 'Bank and cash', 'short', '/accounts?tab=bank', cash.filter((a) => a.amount > 0)),
    line('clients', 'Clients owe on invoices', 'short', '/accounts?tab=invoices', invoices),
    line('staff', 'Staff owe on advances and loans', 'short', '/accounts?tab=loans', staff.map((l) => ({ label: l.employeeName, detail: l.kind === 'loan' ? 'Loan' : 'Salary advance', amount: l.left }))),
    line('property', 'Equipment and other property', 'long', '/accounts?tab=balance&view=property', property.filter((a) => a.kind !== 'deposit').map(thing)),
    line('deposits', 'Deposits paid', 'long', '/accounts?tab=balance&view=property', property.filter((a) => a.kind === 'deposit').map(thing)),
  ];
  const debts = [
    line('overdrawn', 'Overdrawn bank accounts', 'short', '/accounts?tab=bank', cash.filter((a) => a.amount < 0).map((a) => ({ ...a, amount: -a.amount }))),
    line('bills', 'Bills to pay', 'short', '/accounts?tab=bills', bills),
    line('salaries', 'Salaries to pay', 'short', '/hr?tab=payroll', salaries),
    line('settlements', 'Final settlements to pay', 'short', '/accounts?tab=settlements', settlements.filter((s) => s.amount > 0)),
    line('taxes', 'Tax and EOBI to deposit', 'short', '/accounts?tab=taxes', taxes.map((t) => ({ label: `${t.label}, ${monthName(t.month)}`, detail: '', amount: t.left }))),
    line('loans', 'Company loans, due within a year', 'short', '/accounts?tab=loans&view=company', borrowed.map(loan((l) => l.soon))),
    line('loansLater', 'Company loans, due later', 'long', '/accounts?tab=loans&view=company', borrowed.map(loan((l) => l.left - l.soon))),
  ];
  const [owned, owed] = [sum(assets), sum(debts)];
  const moved = (side, amount) => Math.round(sum(ownerMoves.filter((m) => m[side]), (m) => pkr(m[amount], m[side].currency)));
  const [putIn, takenOut] = [moved('to', 'amountIn'), moved('from', 'amountOut')];
  const worth = owned - owed;
  return { on, rate: held.rate, assets, debts, owned, owed, worth, putIn, takenOut, kept: worth - putIn + takenOut };
}

async function keptCopy(owner, on) {
  if (!isMonthEnd(on)) return null;
  return (await MonthClose.findOne({ owner, month: on.slice(0, 7), status: 'closed' }).select('sheet').lean())?.sheet || null;
}

async function balanceSheet(owner, on) {
  const copy = await keptCopy(owner, on);
  return copy ? { ...copy, final: true } : { ...(await calculate(owner, on)), final: false };
}

// What is still missing for the sheet to be right.
async function gaps(owner, on) {
  const [held, loose, missing] = await Promise.all([balances(owner, { until: on }), unassigned(owner), boughtButMissing(owner)]);
  const list = [];
  const add = (text, href) => list.push({ text, href });
  if (!held.accounts.length) add('No bank account or cash box has been added yet, so the money is missing', '/accounts?tab=bank');
  held.accounts.filter((a) => a.openingDate > on).forEach((a) => add(`${a.name} is only in the ERP from ${a.openingDate}, so its money is not counted here`, '/accounts?tab=bank'));
  const open = loose.filter((r) => r.day <= on).length;
  if (open) add(`${count(open, 'payment is', 'payments are')} not linked to a bank account, so the money in the bank can be wrong`, '/accounts?tab=bank');
  const wrong = isMonthEnd(on) ? held.accounts.filter((a) => {
    const check = a.checks.find((c) => c.month === on.slice(0, 7));
    return !a.archived && a.openingDate <= on && (!check || Math.abs(check.balance - a.balance) >= 1);
  }) : [];
  if (wrong.length) add(`${wrong.map((a) => a.name).join(', ')}: not compared with the bank statement yet, or it does not match`, '/accounts?tab=bank');
  const bought = missing.filter((e) => keyOf(e.date) <= on).length;
  if (bought) add(`${count(bought, 'equipment purchase is', 'equipment purchases are')} not on the list of property`, '/accounts?tab=balance&view=property');
  return list;
}

module.exports = { balanceSheet, calculate, gaps, isMonthEnd, monthEndBefore };
