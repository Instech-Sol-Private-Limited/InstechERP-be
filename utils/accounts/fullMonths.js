// The result of past months with the salaries that belong to them. A salary is paid in the next month and marked as
// paid later still, so until then a month would look better than it was.
const Employee = require('../../models/Employee');
const Payroll = require('../../models/Payroll');
const { convert, getCurrencySetting } = require('../currency');
const { monthResult } = require('./closing');

// `salaries` says where the figure comes from: paid, owed (made but not paid yet) or record (none made, so what is on record).
async function fullMonths(owner, months) {
  const [results, rows, people, setting] = await Promise.all([
    Promise.all(months.map((m) => monthResult(owner, m))),
    Payroll.find({ owner, month: { $in: months } }).select('month netSalary currency status').lean(),
    Employee.find({ owner, basicSalary: { $gt: 0 } }).select('basicSalary dateOfJoining lastWorkingDay status').lean(),
    getCurrencySetting(owner),
  ]);
  const monthOf = (date) => date?.toISOString().slice(0, 7);
  return results.map((r, i) => {
    const month = months[i];
    const mine = rows.filter((p) => p.month === month);
    // A month in which nothing was recorded says nothing about salaries either.
    if (!mine.length && !r.income && !r.expenses) return { ...r, month, salaries: 'paid' };
    const there = people.filter((p) => (!p.dateOfJoining || monthOf(p.dateOfJoining) <= month) && (p.status === 'active' || monthOf(p.lastWorkingDay) >= month));
    const payroll = Math.round(mine.length ? mine.reduce((s, p) => s + convert(p.netSalary, p.currency || 'PKR', 'PKR', setting.usdToPkrRate), 0) : there.reduce((s, p) => s + p.basicSalary, 0));
    return { ...r, month, payroll, profit: r.income - r.expenses - payroll, salaries: !mine.length ? 'record' : mine.some((p) => p.status !== 'paid') ? 'owed' : 'paid' };
  });
}

module.exports = { fullMonths };
