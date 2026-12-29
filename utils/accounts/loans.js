// What is left to repay on advances and loans. It follows from the salaries: whatever a salary took off is
// credited to the oldest loan of that kind that had already started.
const Payroll = require('../../models/Payroll');
const StaffLoan = require('../../models/StaffLoan');

const FIELD = { advance: 'advance', loan: 'loanDeduction' };

// `rows` are the employee's salaries that count. Returns the loans with `repaid` and `left`.
function repayments(loans, rows) {
  const result = [...loans].sort((a, b) => a.startMonth.localeCompare(b.startMonth) || a.createdAt - b.createdAt).map((l) => ({ ...l, repaid: l.settled || 0, left: Math.max(l.amount - (l.settled || 0), 0) }));
  for (const row of [...rows].sort((a, b) => a.month.localeCompare(b.month))) {
    for (const kind of Object.keys(FIELD)) {
      let taken = Number(row[FIELD[kind]] || 0);
      for (const loan of result) {
        if (!taken) break;
        if (loan.kind !== kind || loan.startMonth > row.month) continue;
        const part = Math.min(taken, loan.left);
        loan.repaid += part;
        loan.left -= part;
        taken -= part;
      }
    }
  }
  return result;
}

// `planned` also counts salaries that are prepared but not paid yet. `exceptMonth` leaves one month out.
async function loansOf(owner, { employees, planned = false, exceptMonth } = {}) {
  const people = employees ? { employee: { $in: employees } } : {};
  const loans = await StaffLoan.find({ owner, status: 'given', ...people }).lean();
  if (!loans.length) return [];
  const rows = await Payroll.find({ owner, employee: { $in: loans.map((l) => l.employee) }, ...(planned ? {} : { status: 'paid' }), ...(exceptMonth && { month: { $ne: exceptMonth } }), $or: [{ advance: { $gt: 0 } }, { loanDeduction: { $gt: 0 } }] }).select('employee month advance loanDeduction currency').lean();
  const ids = [...new Set(loans.map((l) => String(l.employee)))];
  return ids.flatMap((id) => repayments(loans.filter((l) => String(l.employee) === id), rows.filter((r) => String(r.employee) === id && r.currency !== 'USD')));
}

module.exports = { FIELD, repayments, loansOf };
