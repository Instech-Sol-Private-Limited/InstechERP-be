// The figures the Accounts department is measured on, worked out from what is already in the ERP.
const Expense = require('../../models/Expense');
const Invoice = require('../../models/Invoice');
const MonthClose = require('../../models/MonthClose');
const PayrollRun = require('../../models/PayrollRun');
const TaxDate = require('../../models/TaxDate');
const { convert } = require('../currency');
const { addMonths, todayKey } = require('../calendar');
const { balances } = require('./ledger');
const { monthResult } = require('./closing');
const { withPayments } = require('./invoices');
const { lastDayOf } = require('./pay');

const FIGURES = [
  { key: 'daysToPay', label: 'Time clients take to pay', unit: 'days', better: 'lower', about: 'From the date of the invoice to its last payment' },
  { key: 'overdue', label: 'Money that is overdue', unit: '%', better: 'lower', about: 'Of everything clients still owe on invoices' },
  { key: 'billsOnTime', label: 'Bills paid on time', unit: '%', better: 'higher', target: 100, about: 'Paid on or before the due date' },
  { key: 'salariesOnTime', label: 'Salaries paid on time', unit: '%', better: 'higher', target: 100, about: 'Months paid by the payday in Accounts settings' },
  { key: 'taxOnTime', label: 'Tax dates kept', unit: '%', better: 'higher', target: 100, about: 'Of the dates on the tax calendar that were done' },
  { key: 'closeDays', label: 'Time to close a month', unit: 'days', better: 'lower', about: 'From the last day of the month until it was closed' },
  { key: 'margin', label: 'Profit margin', unit: '%', better: 'higher', about: 'What is left of the income after expenses and salaries' },
  { key: 'runway', label: 'Runway', unit: 'months', better: 'higher', about: 'How long the money in your accounts lasts at the spending of the last three full months' },
];

const mean = (list) => (list.length ? Math.round(list.reduce((s, n) => s + n, 0) / list.length) : null);
const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const days = (from, to) => Math.max(0, Math.round((new Date(to) - new Date(from)) / 86400000));
const previousMonths = (count) => Array.from({ length: count }, (_, i) => addMonths(`${todayKey().slice(0, 7)}-01`, -(i + 1)).slice(0, 7));

// Months the cash lasts. Null without accounts or without spending.
async function runway(owner) {
  const [held, results] = await Promise.all([balances(owner), Promise.all(previousMonths(3).map((m) => monthResult(owner, m)))]);
  const spent = results.map((r) => r.expenses + r.payroll).filter(Boolean);
  if (!held.accounts.length || !spent.length) return null;
  return Math.max(0, Math.round((held.total / (spent.reduce((s, n) => s + n, 0) / spent.length)) * 10) / 10);
}

async function accountsFigures(owner, settings) {
  const today = todayKey();
  const from = addMonths(today, -12);
  const [sent, bills, runs, closes, dates, results, held, lasts] = await Promise.all([
    Invoice.find({ owner, status: 'sent' }).lean(),
    Expense.find({ owner, dueDate: { $ne: null, $gte: from, $lte: today } }).select('status dueDate paidOn date').lean(),
    PayrollRun.find({ owner, status: 'paid', paidAt: { $gte: new Date(from) } }).select('month paidAt').lean(),
    MonthClose.find({ owner, status: 'closed', closedAt: { $gte: new Date(from) } }).select('month closedAt').lean(),
    TaxDate.find({ owner }).select('done due finished').lean(),
    Promise.all(previousMonths(12).map((m) => monthResult(owner, m))),
    balances(owner),
    runway(owner),
  ]);
  const invoices = await withPayments(owner, sent);
  const paid = invoices.filter((i) => i.state === 'paid' && i.paidOn >= from);
  const open = invoices.filter((i) => i.left > 0);
  const owed = (list) => list.reduce((s, i) => s + convert(i.left, i.currency, 'PKR', held.rate), 0);
  // A bill still unpaid after its due date is late too.
  const dueBills = bills.filter((b) => b.status === 'paid' || b.dueDate < today);
  const done = dates.flatMap((d) => d.done).filter((d) => d.on >= from);
  const missed = dates.filter((d) => !d.finished && d.due < today).length;
  const income = results.reduce((s, r) => s + r.income, 0);
  const inTime = (r) => todayKey(r.paidAt) <= `${addMonths(`${r.month}-01`, 1).slice(0, 7)}-${String(settings.payday).padStart(2, '0')}`;

  return {
    from,
    values: {
      daysToPay: [mean(paid.map((i) => days(i.issueDate, i.paidOn))), paid.length],
      overdue: [open.length ? share(owed(open.filter((i) => i.state === 'overdue')), owed(open)) : null, open.length],
      billsOnTime: [share(dueBills.filter((b) => b.status === 'paid' && (b.paidOn || b.date.toISOString().slice(0, 10)) <= b.dueDate).length, dueBills.length), dueBills.length],
      salariesOnTime: [share(runs.filter(inTime).length, runs.length), runs.length],
      taxOnTime: [share(done.filter((d) => d.on <= d.due).length, done.length + missed), done.length + missed],
      closeDays: [mean(closes.map((c) => days(lastDayOf(c.month), todayKey(c.closedAt)))), closes.length],
      margin: [income ? Math.round((results.reduce((s, r) => s + r.profit, 0) / income) * 100) : null, results.filter((r) => r.income).length],
      runway: [lasts, held.accounts.length],
    },
  };
}

module.exports = { FIGURES, accountsFigures, previousMonths, runway };
