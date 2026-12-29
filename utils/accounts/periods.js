// Closed months. Every route that changes money asks here first.
const MonthClose = require('../../models/MonthClose');
const { fail } = require('../hr/access');

const monthOf = (value) => (value instanceof Date ? value.toISOString() : String(value || '')).slice(0, 7);
const name = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// `dates` are days, months or Dates. Empty ones are ignored.
async function assertOpen(owner, ...dates) {
  const months = [...new Set(dates.map(monthOf).filter((m) => /^\d{4}-\d{2}$/.test(m)))];
  const closed = months.length && (await MonthClose.findOne({ owner, month: { $in: months }, status: 'closed' }).select('month').lean());
  if (closed) throw fail(409, `${name(closed.month)} is closed. Use a later date, or ask the Operations Manager to open the month again.`);
}

module.exports = { assertOpen, monthOf, monthName: name };
