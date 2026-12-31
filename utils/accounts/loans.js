// What is left to repay on advances and loans. It follows from the salaries: whatever a salary took off is
// credited to the oldest loan of that kind that had already started. Final settlements, money paid back by hand
// and what was written off count too.
const Payroll = require('../../models/Payroll');
const Settlement = require('../../models/Settlement');
const StaffLoan = require('../../models/StaffLoan');
const { addDays } = require('../calendar');

const FIELD = { advance: 'advance', loan: 'loanDeduction' };
const dayOf = (row) => (row.paidDate ? new Date(row.paidDate).toISOString().slice(0, 10) : null);

// Everything that lowered a loan outside of the salaries.
function byHand(loan, settledOn) {
  return [
    ...(loan.settled ? [{ kind: 'settlement', day: settledOn || null, amount: loan.settled }] : []),
    ...(loan.returns || []).map((r) => ({ kind: 'returned', id: r._id, day: r.day, amount: r.amount, note: r.note })),
    ...(loan.writtenOff?.amount ? [{ kind: 'written_off', day: loan.writtenOff.day, amount: loan.writtenOff.amount, note: loan.writtenOff.reason }] : []),
  ];
}

// `rows` are the employee's salaries that count. Returns the loans with `repaid`, `left` and `history`.
function repayments(loans, rows, { settledOn, until } = {}) {
  const result = [...loans].sort((a, b) => a.startMonth.localeCompare(b.startMonth) || a.createdAt - b.createdAt).map((l) => {
    const history = byHand(l, settledOn).filter((h) => !until || !h.day || h.day <= until);
    const repaid = history.reduce((s, h) => s + h.amount, 0);
    return { ...l, repaid, left: Math.max(l.amount - repaid, 0), history };
  });
  for (const row of [...rows].sort((a, b) => a.month.localeCompare(b.month))) {
    for (const kind of Object.keys(FIELD)) {
      let taken = Number(row[FIELD[kind]] || 0);
      for (const loan of result) {
        if (!taken) break;
        if (loan.kind !== kind || loan.startMonth > row.month) continue;
        const part = Math.min(taken, loan.left);
        if (part > 0) loan.history.push({ kind: 'salary', month: row.month, day: dayOf(row), amount: part });
        loan.repaid += part;
        loan.left -= part;
        taken -= part;
      }
    }
  }
  return result;
}

// `planned` also counts salaries that are prepared but not paid yet. `exceptMonth` leaves one month out.
// `until` shows how it was at the end of a day; a salary counts from the end of its month, paid or not.
async function loansOf(owner, { employees, planned = false, exceptMonth, until } = {}) {
  const people = employees ? { employee: { $in: employees } } : {};
  const loans = await StaffLoan.find({ owner, status: 'given', ...people, ...(until && { givenOn: { $lte: until } }) }).lean();
  if (!loans.length) return [];
  const employee = { $in: loans.map((l) => l.employee) };
  const [found, settlements] = await Promise.all([
    Payroll.find({ owner, employee, ...(planned || until ? {} : { status: 'paid' }), ...(exceptMonth && { month: { $ne: exceptMonth } }), $or: [{ advance: { $gt: 0 } }, { loanDeduction: { $gt: 0 } }] }).select('employee month advance loanDeduction currency status paidDate').lean(),
    Settlement.find({ owner, employee, status: 'paid' }).select('employee paidOn').lean(),
  ]);
  const rows = until ? found.filter((r) => r.month < addDays(until, 1).slice(0, 7) || (r.status === 'paid' && (dayOf(r) || `${r.month}-01`) <= until)) : found;
  const ids = [...new Set(loans.map((l) => String(l.employee)))];
  return ids.flatMap((id) => repayments(loans.filter((l) => String(l.employee) === id), rows.filter((r) => String(r.employee) === id && r.currency !== 'USD'), { settledOn: settlements.find((s) => String(s.employee) === id)?.paidOn, until }));
}

module.exports = { FIELD, repayments, loansOf };
