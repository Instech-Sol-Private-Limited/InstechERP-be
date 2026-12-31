// Tax and EOBI: how much was held back each month, how much has been deposited, and the dates to keep.
const Expense = require('../../models/Expense');
const Payroll = require('../../models/Payroll');
const Settlement = require('../../models/Settlement');
const TaxDeposit = require('../../models/TaxDeposit');
const { convert, getCurrencySetting } = require('../currency');
const { addDays, addMonths, todayKey } = require('../calendar');
const { lastDayOf } = require('./pay');

const LABELS = { salary: 'Income tax from salaries', vendor: 'Tax held back from suppliers', eobi: 'EOBI' };
// Tax goes to the FBR within a week of the week it was held back in, EOBI by the 15th of the next month.
const lastChance = (kind, month) => addDays(lastDayOf(month), kind === 'eobi' ? 15 : 14);

// With `until` it shows how it was at the end of a day: salaries count from the end of their month, paid or not.
async function taxMonths(owner, { from, to, until }) {
  const months = { $gte: from, $lte: to };
  const [payrolls, settlements, bills, deposits, setting] = await Promise.all([
    Payroll.find({ owner, ...(until ? {} : { status: 'paid' }), month: months, $or: [{ tax: { $gt: 0 } }, { eobi: { $gt: 0 } }, { eobiEmployer: { $gt: 0 } }] }).select('month tax eobi eobiEmployer currency status paidDate').lean(),
    Settlement.find({ owner, status: until ? { $in: ['approved', 'paid'] } : 'paid', lastDay: { $gte: `${from}-01`, $lte: until || `${to}-31` } }).select('lastDay lines eobiEmployer').lean(),
    Expense.find({ owner, status: 'paid', taxWithheld: { $gt: 0 } }).select('taxWithheld currency paidOn date').lean(),
    TaxDeposit.find({ owner, month: months, ...(until && { paidOn: { $lte: until } }) }).lean(),
    getCurrencySetting(owner),
  ]);
  const pkr = (amount, currency) => convert(amount || 0, currency || 'PKR', 'PKR', setting.usdToPkrRate);
  const rows = {};
  const row = (month, kind) => (rows[`${month} ${kind}`] ||= { month, kind, label: LABELS[kind], held: 0, deposited: 0 });
  payrolls.forEach((p) => {
    if (until && p.month >= addDays(until, 1).slice(0, 7) && !(p.status === 'paid' && p.paidDate && p.paidDate.toISOString().slice(0, 10) <= until)) return;
    if (p.tax) row(p.month, 'salary').held += pkr(p.tax, p.currency);
    if (p.eobi || p.eobiEmployer) row(p.month, 'eobi').held += pkr((p.eobi || 0) + (p.eobiEmployer || 0), p.currency);
  });
  settlements.forEach((s) => {
    const line = (kind) => s.lines.filter((l) => l.kind === kind && l.side === 'take').reduce((sum, l) => sum + l.amount, 0);
    const month = s.lastDay.slice(0, 7);
    if (line('tax')) row(month, 'salary').held += line('tax');
    if (line('eobi') || s.eobiEmployer) row(month, 'eobi').held += line('eobi') + s.eobiEmployer;
  });
  bills.forEach((b) => {
    const day = b.paidOn || b.date.toISOString().slice(0, 10);
    if (until && day > until) return;
    const month = day.slice(0, 7);
    if (month >= from && month <= to) row(month, 'vendor').held += pkr(b.taxWithheld, b.currency);
  });
  deposits.forEach((d) => { row(d.month, d.kind).deposited += d.amount; });
  const today = todayKey();
  return Object.values(rows)
    .map((r) => {
      const [held, deposited] = [Math.round(r.held), Math.round(r.deposited)];
      const left = Math.max(held - deposited, 0);
      return { ...r, held, deposited, left, by: lastChance(r.kind, r.month), late: left >= 1 && lastChance(r.kind, r.month) < today };
    })
    .sort((a, b) => b.month.localeCompare(a.month) || a.label.localeCompare(b.label));
}

const STEP = { month: 1, quarter: 3, year: 12 };
// The date after `due`. `day` keeps a 31st from slipping to the 28th for good.
function nextDue({ every, due, day }) {
  if (every === 'week') return addDays(due, 7);
  if (!STEP[every]) return due;
  const next = addMonths(`${due.slice(0, 7)}-01`, STEP[every]).slice(0, 7);
  return `${next}-${String(Math.min(day, Number(lastDayOf(next).slice(8)))).padStart(2, '0')}`;
}

// The first dates of a ready-made reminder, from today on.
function firstDues({ every, dates, each }, today = todayKey()) {
  if (every === 'week') return [addDays(today, (7 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7)];
  const pad = (n) => String(n).padStart(2, '0');
  const year = Number(today.slice(0, 4));
  const all = [year, year + 1].flatMap((y) => (every === 'month' ? Array.from({ length: 12 }, (_, m) => [m + 1, dates[0][1]]) : dates).map(([m, d]) => `${y}-${pad(m)}-${pad(d)}`)).filter((d) => d >= today).sort();
  return all.slice(0, each ? dates.length : 1);
}

module.exports = { LABELS, firstDues, nextDue, taxMonths };
