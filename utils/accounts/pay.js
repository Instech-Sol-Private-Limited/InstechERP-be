// Works out salaries: attendance, tax, EOBI and repayments. Amounts are whole rupees.
const Employee = require('../../models/Employee');
const Journey = require('../../models/Journey');
const LeaveRequest = require('../../models/LeaveRequest');
const Payroll = require('../../models/Payroll');
const { todayKey, workingDays } = require('../calendar');
const { shiftFor, workingDaysOf } = require('../shifts');
const { monthlyTimesheet } = require('../timesheet');
const { FIELD, loansOf } = require('./loans');

const round = Math.round;
const keyOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : '');
const lastDayOf = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((new Date(to) - new Date(from)) / 86400000) + 1;

function yearlyTax(slabs, income) {
  const slab = [...slabs].sort((a, b) => b.from - a.from).find((s) => income > s.from);
  return slab ? slab.fixed + ((income - slab.from) * slab.rate) / 100 : 0;
}

// The tax year runs from July to June.
const taxYearStart = (month) => `${Number(month.slice(0, 4)) - (month.slice(5) < '07' ? 1 : 0)}-07`;
const monthsFrom = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

// Tax for one month: an equal share of the tax on the regular salary of this tax year, plus the tax that anything
// out of the ordinary (`extra`, which can be negative) adds or saves. `until` is the last month worked, if they leave.
function monthlyTax(settings, { regular, extra = 0, month, joined = '', until }) {
  if (!settings.salaryTax) return 0;
  const start = taxYearStart(month);
  const first = joined.slice(0, 7) > start ? joined.slice(0, 7) : start;
  const months = until ? monthsFrom(first, until) + 1 : 12 - monthsFrom(start, first);
  const year = regular * Math.max(months, 1);
  const base = yearlyTax(settings.taxSlabs, year);
  return Math.max(0, round(base / Math.max(months, 1) + yearlyTax(settings.taxSlabs, Math.max(year + extra, 0)) - base));
}

const eobiOf = (settings) => (settings.eobi ? { eobi: round((settings.eobiWage * settings.eobiEmployee) / 100), eobiEmployer: round((settings.eobiWage * settings.eobiEmployer) / 100) } : { eobi: 0, eobiEmployer: 0 });

// Days in a month that were not worked and are not paid. Half days and days without a record are paid.
async function daysOff(employee, month, until = lastDayOf(month)) {
  const [sheet, leaves, shift] = await Promise.all([
    monthlyTimesheet(employee, month),
    LeaveRequest.find({ employee: employee._id, status: 'approved', type: 'unpaid', startDate: { $lte: until }, endDate: { $gte: `${month}-01` } }).select('startDate endDate').lean(),
    shiftFor(employee),
  ]);
  const weekdays = workingDaysOf(shift);
  const start = `${month}-01`;
  const unpaid = new Set(leaves.flatMap((l) => workingDays(l.startDate > start ? l.startDate : start, l.endDate < until ? l.endDate : until, weekdays)));
  // Somebody may have come in on a day of leave after all.
  sheet.days.forEach((d) => { if (['present', 'late', 'half_day'].includes(d.status)) unpaid.delete(d.date); });
  const absent = sheet.days.filter((d) => d.status === 'absent' && d.date <= until && !unpaid.has(d.date)).length;
  return { summary: sheet.summary, unpaid: unpaid.size, absent, workingDays: workingDays(start, until, weekdays).length };
}

// The salaries still missing for a month, ready to be saved. Nothing is written here.
async function prepareMonth(owner, month, settings, { cutAbsence = true } = {}) {
  const [start, end] = [`${month}-01`, lastDayOf(month)];
  const [employees, rows, leaving, loans] = await Promise.all([
    Employee.find({ owner, status: 'active' }).sort('employeeName').lean(),
    Payroll.find({ owner, month }).select('employee').lean(),
    Journey.find({ owner, kind: 'offboarding', status: 'active', date: { $gte: start, $lte: end } }).select('employee date').lean(),
    loansOf(owner, { planned: true, exceptMonth: month }),
  ]);
  const has = new Set(rows.map((r) => String(r.employee)));
  const leaves = new Map(leaving.map((j) => [String(j.employee), j.date]));
  const ready = [];
  const skipped = [];
  const wanted = employees.filter((e) => !has.has(String(e._id)) && keyOf(e.dateOfJoining) <= end);

  await Promise.all(wanted.map(async (e) => {
    const person = { employee: e._id, employeeName: e.employeeName, role: e.designation, department: e.department };
    if (leaves.has(String(e._id))) return skipped.push({ ...person, why: `Leaves on ${leaves.get(String(e._id))}. Their final settlement covers this month.` });
    if (!e.basicSalary) return skipped.push({ ...person, why: 'No salary on their employee record.' });

    const joined = keyOf(e.dateOfJoining);
    const off = await daysOff(e, month);
    const notes = [];
    let baseSalary = e.basicSalary;
    if (joined > start) {
      const days = daysBetween(joined, end);
      baseSalary = round((e.basicSalary * days) / daysBetween(start, end));
      notes.push(`Joined on ${joined}, so ${days} days are paid`);
    }
    const cutDays = off.unpaid + (cutAbsence ? off.absent : 0);
    const deductions = Math.min(baseSalary, round((e.basicSalary / settings.dayDivisor) * cutDays));
    if (cutDays) notes.push(`${cutDays} unpaid ${cutDays === 1 ? 'day' : 'days'} taken off`);
    if (off.summary.noRecordDays) notes.push(`${off.summary.noRecordDays} working ${off.summary.noRecordDays === 1 ? 'day has' : 'days have'} no attendance record and ${off.summary.noRecordDays === 1 ? 'is' : 'are'} paid`);
    if (month >= todayKey().slice(0, 7)) notes.push('The month is not over yet');

    const earned = baseSalary - deductions;
    const tax = monthlyTax(settings, { regular: e.basicSalary, extra: earned - e.basicSalary, month, joined });
    const { eobi, eobiEmployer } = eobiOf(settings);
    const row = { ...person, month, currency: 'PKR', workingDays: off.workingDays, presentDays: off.summary.workedDays, paidLeaves: Math.max(off.summary.leaveDays - off.unpaid, 0), unpaidLeaves: off.unpaid, absentDays: off.absent, lateDays: off.summary.lateDays, baseSalary, deductions, tax: Math.min(tax, earned), eobi: 0, eobiEmployer, advance: 0, loanDeduction: 0 };
    let left = earned - row.tax;
    row.eobi = Math.min(eobi, left);
    left -= row.eobi;
    for (const loan of loans.filter((l) => String(l.employee) === String(e._id) && l.startMonth <= month && l.left > 0)) {
      const part = Math.min(loan.instalment, loan.left, left);
      row[FIELD[loan.kind]] += part;
      left -= part;
    }
    ready.push({ ...row, net: left, notes });
  }));
  const byName = (a, b) => a.employeeName.localeCompare(b.employeeName);
  return { ready: ready.sort(byName), skipped: skipped.sort(byName) };
}

module.exports = { daysBetween, daysOff, eobiOf, keyOf, lastDayOf, monthlyTax, monthsFrom, prepareMonth, round, taxYearStart, yearlyTax };
