// Works out salaries: attendance, tax, EOBI and repayments. Amounts are whole rupees.
const Employee = require('../../models/Employee');
const Journey = require('../../models/Journey');
const AttendanceCorrection = require('../../models/AttendanceCorrection');
const LeaveRequest = require('../../models/LeaveRequest');
const Payroll = require('../../models/Payroll');
const { todayKey } = require('../calendar');
const { daysAtWork } = require('../holidays');
const { shiftFor } = require('../shifts');
const { monthlyTimesheet } = require('../timesheet');
const { waitingAdjustments, withAdjustment } = require('./adjustments');
const { FIELD, loansOf } = require('./loans');
const { keyOf, monthlyTax, monthsFrom, round, taxYearStart, yearlyTax } = require('./tax');

const lastDayOf = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((new Date(to) - new Date(from)) / 86400000) + 1;

const eobiOf = (settings) => (settings.eobi ? { eobi: round((settings.eobiWage * settings.eobiEmployee) / 100), eobiEmployer: round((settings.eobiWage * settings.eobiEmployer) / 100) } : { eobi: 0, eobiEmployer: 0 });

// Days in a month that were not worked and are not paid. Half days and days without a record are paid.
async function daysOff(employee, month, until = lastDayOf(month)) {
  const [sheet, leaves, shift] = await Promise.all([
    monthlyTimesheet(employee, month),
    LeaveRequest.find({ employee: employee._id, status: 'approved', type: 'unpaid', startDate: { $lte: until }, endDate: { $gte: `${month}-01` } }).select('startDate endDate').lean(),
    shiftFor(employee),
  ]);
  const start = `${month}-01`;
  const scheduled = await daysAtWork(employee.owner, shift, start, until);
  const unpaid = new Set(scheduled.filter((d) => leaves.some((l) => l.startDate <= d && l.endDate >= d)));
  // Somebody may have come in on a day of leave after all.
  sheet.days.forEach((d) => { if (['present', 'late', 'half_day'].includes(d.status)) unpaid.delete(d.date); });
  const absent = sheet.days.filter((d) => d.status === 'absent' && d.date <= until && !unpaid.has(d.date)).length;
  return { summary: sheet.summary, unpaid: unpaid.size, absent, byRule: sheet.days.filter((d) => d.status === 'absent' && d.why && d.date <= until && !unpaid.has(d.date)).length, workingDays: scheduled.length };
}

// The salaries still missing for a month, ready to be saved. Nothing is written here.
async function prepareMonth(owner, month, settings, { cutAbsence = true } = {}) {
  const [start, end] = [`${month}-01`, lastDayOf(month)];
  const [employees, rows, leaving, loans, adjustments, asked] = await Promise.all([
    Employee.find({ owner, status: 'active' }).sort('employeeName').lean(),
    Payroll.find({ owner, month }).select('employee').lean(),
    Journey.find({ owner, kind: 'offboarding', status: 'active', date: { $gte: start, $lte: end } }).select('employee date').lean(),
    loansOf(owner, { planned: true, exceptMonth: month }),
    waitingAdjustments({ owner, currency: 'PKR', month: { $lte: month } }),
    AttendanceCorrection.find({ owner, status: 'pending', date: { $gte: start, $lte: end } }).select('employee').lean(),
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
    if (cutAbsence && off.byRule) notes.push(`${off.byRule} ${off.byRule === 1 ? 'day counts' : 'days count'} as absent because a check-in or check-out is missing`);
    const extra = off.summary.overtimeMinutes;
    if (extra) notes.push(`${Math.floor(extra / 60)}h ${String(extra % 60).padStart(2, '0')}m of overtime is not in this salary yet. Add the amount under Overtime`);
    if (off.summary.noRecordDays) notes.push(`${off.summary.noRecordDays} working ${off.summary.noRecordDays === 1 ? 'day has' : 'days have'} no attendance record and ${off.summary.noRecordDays === 1 ? 'is' : 'are'} paid`);
    if (month >= todayKey().slice(0, 7)) notes.push('The month is not over yet');

    if (off.summary.correctedDays) notes.push(`${off.summary.correctedDays} attendance ${off.summary.correctedDays === 1 ? 'day was' : 'days were'} corrected`);
    const open = asked.filter((c) => String(c.employee) === String(e._id)).length;
    if (open) notes.push(`${open} attendance ${open === 1 ? 'correction is' : 'corrections are'} still waiting for an answer`);

    const earned = baseSalary - deductions;
    const tax = monthlyTax(settings, { regular: e.basicSalary, extra: earned - e.basicSalary, month, joined });
    const { eobi, eobiEmployer } = eobiOf(settings);
    const row = { ...person, month, currency: 'PKR', workingDays: off.workingDays, presentDays: off.summary.workedDays, paidLeaves: Math.max(off.summary.leaveDays - off.unpaid, 0), unpaidLeaves: off.unpaid, absentDays: off.absent, lateDays: off.summary.lateDays, baseSalary, deductions, tax: Math.min(tax, earned), eobi: 0, eobiEmployer, advance: 0, loanDeduction: 0, arrears: 0, recovery: 0 };
    const used = [];
    let left = earned - row.tax;
    row.eobi = Math.min(eobi, left);
    left -= row.eobi;
    for (const a of adjustments.filter((x) => String(x.employee) === String(e._id))) {
      const change = withAdjustment(row, a, { settings, employee: e });
      if (!change) {
        notes.push(`Rs ${a.amount.toLocaleString('en-US')} to take back for ${a.month} is more than this salary, so it waits`);
        continue;
      }
      left += (a.side === 'add' ? a.amount : -a.amount) - (change.tax - row.tax);
      Object.assign(row, change);
      used.push(a._id);
      notes.push(`${a.side === 'add' ? 'Added' : 'Taken back'} for ${a.month}: Rs ${a.amount.toLocaleString('en-US')}`);
    }
    for (const loan of loans.filter((l) => String(l.employee) === String(e._id) && l.startMonth <= month && l.left > 0)) {
      const part = Math.min(loan.instalment, loan.left, left);
      row[FIELD[loan.kind]] += part;
      left -= part;
    }
    ready.push({ ...row, net: left, notes, adjustments: used });
  }));
  const byName = (a, b) => a.employeeName.localeCompare(b.employeeName);
  return { ready: ready.sort(byName), skipped: skipped.sort(byName) };
}

module.exports = { daysBetween, daysOff, eobiOf, keyOf, lastDayOf, monthlyTax, monthsFrom, prepareMonth, round, taxYearStart, yearlyTax };
