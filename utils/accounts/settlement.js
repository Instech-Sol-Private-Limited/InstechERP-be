// Works out a final settlement. Accounts can change every line afterwards.
const Employee = require('../../models/Employee');
const EmployeeAsset = require('../../models/EmployeeAsset');
const Expense = require('../../models/Expense');
const ExpenseRequest = require('../../models/ExpenseRequest');
const Journey = require('../../models/Journey');
const LeaveRequest = require('../../models/LeaveRequest');
const Payroll = require('../../models/Payroll');
const { workingDays } = require('../calendar');
const { shiftFor, workingDaysOf } = require('../shifts');
const { closeIfDone } = require('../hr/journeys');
const { SETTLEMENT_STEPS } = require('../hr/journeySteps');
const { waitingAdjustments } = require('./adjustments');
const { loansOf } = require('./loans');
const { daysBetween, daysOff, eobiOf, keyOf, lastDayOf, monthlyTax, monthsFrom, round, taxYearStart, yearlyTax } = require('./pay');
const { monthName } = require('./periods');

const money = (n) => `Rs ${round(n).toLocaleString('en-US')}`;
const count = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

// Full months between two days.
function monthsWorked(from, to) {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.max(0, (y2 - y1) * 12 + m2 - m1 - (d2 + 1 < d1 ? 1 : 0));
}

// Tax on the last payment. With a salary record for every month of this tax year it is exact: the tax on
// everything earned, less what was already taken. Otherwise it is worked out like a normal month.
async function lastTax({ settings, employee, month, joined, salary, taxable, inSheet, hints }) {
  if (!settings.salaryTax || taxable <= 0) return 0;
  const start = taxYearStart(month);
  const first = joined > `${start}-01` ? joined.slice(0, 7) : start;
  const rows = await Payroll.find({ employee: employee._id, currency: 'PKR', month: { $gte: first, $lte: month } }).select('month grossSalary deductions recovery tax').lean();
  if (new Set(rows.map((r) => r.month)).size === monthsFrom(first, month) + (inSheet ? 1 : 0)) {
    const earned = rows.reduce((s, r) => s + r.grossSalary - (r.deductions || 0) - (r.recovery || 0), 0);
    const taken = rows.reduce((s, r) => s + (r.tax || 0), 0);
    const due = round(yearlyTax(settings.taxSlabs, earned + taxable) - taken);
    if (due < 0) hints.push(`About ${money(-due)} more tax was taken this tax year than is due, because it was worked out for a full year. They can claim it in their tax return.`);
    return Math.min(Math.max(due, 0), taxable);
  }
  hints.push('Some months of this tax year have no salary record, so the income tax is an estimate.');
  const at = { month, joined, until: month, regular: salary };
  const tax = inSheet ? monthlyTax(settings, { ...at, extra: taxable }) - monthlyTax(settings, at) : monthlyTax(settings, { ...at, extra: taxable - salary });
  return Math.min(Math.max(tax, 0), taxable);
}

async function calculate(journey, settings) {
  const employee = await Employee.findById(journey.employee).lean();
  const { owner, date: lastDay } = journey;
  const month = lastDay.slice(0, 7);
  const start = `${month}-01`;
  const salary = employee.basicSalary || 0;
  const joined = keyOf(employee.dateOfJoining);
  const reason = journey.exit?.reason;
  const day = salary / settings.dayDivisor;
  const lines = [];
  const hints = [];
  const add = (kind, side, label, amount, detail = '') => { if (round(amount) > 0) lines.push({ kind, side, label, amount: round(amount), detail }); };
  if (!salary) hints.push('There is no salary on the employee record, so most lines could not be worked out.');
  if (!joined) hints.push('There is no joining date on the employee record, so leave and gratuity could not be worked out.');

  // Salary for the last month
  let taxable = 0;
  let pay = 0;
  const [rows, before] = await Promise.all([
    Payroll.find({ owner, employee: employee._id, month: { $lte: month } }).select('month status').sort('-month').lean(),
    new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).toISOString().slice(0, 7),
  ]);
  const paidHere = rows.find((r) => r.month === month);
  if (paidHere) {
    hints.push(`${monthName(month)} is already on the salary sheet, so it is not paid here again. Check that the sheet stops at the last working day.`);
  } else {
    const from = joined > start ? joined : start;
    const days = Math.max(daysBetween(from, lastDay), 0);
    pay = round((salary * days) / daysBetween(start, lastDayOf(month)));
    add('salary', 'add', `Salary for ${monthName(month)}`, pay, `${count(days, 'day')} of ${daysBetween(start, lastDayOf(month))}`);
    const off = await daysOff(employee, month, lastDay);
    const cut = Math.min(pay, round(day * (off.unpaid + off.absent)));
    add('unpaid_days', 'take', 'Unpaid days', cut, `${count(off.unpaid, 'day')} of unpaid leave, ${count(off.absent, 'day')} absent`);
    pay -= cut;
    taxable += pay;
  }
  rows.filter((r) => r.month < month && r.status !== 'paid').forEach((r) => hints.push(`The salary for ${monthName(r.month)} has not been paid yet. Pay it from the salary sheet.`));
  if (joined && joined.slice(0, 7) <= before && !rows.some((r) => r.month === before)) hints.push(`There is no salary record for ${monthName(before)}. Check that it was paid.`);

  // Unused annual leave of this year
  if (settings.leaveDays > 0 && joined) {
    const yearStart = `${lastDay.slice(0, 4)}-01-01`;
    const from = joined > yearStart ? joined : yearStart;
    const leaves = await LeaveRequest.find({ employee: employee._id, status: 'approved', type: 'annual', startDate: { $lte: lastDay }, endDate: { $gte: yearStart } }).select('startDate endDate').lean();
    const weekdays = workingDaysOf(await shiftFor(employee));
    const used = leaves.reduce((s, l) => s + workingDays(l.startDate > yearStart ? l.startDate : yearStart, l.endDate < lastDay ? l.endDate : lastDay, weekdays).length, 0);
    const earned = Math.floor(((settings.leaveDays * daysBetween(from, lastDay)) / 365) * 2) / 2;
    const left = Math.max(earned - used, 0);
    add('leave', 'add', 'Unused annual leave', left * day, `${left} of ${earned} days earned this year, at ${money(day)} a day`);
    if (used > earned) hints.push(`They took ${count(used - earned, 'day')} more annual leave than they had earned. Nothing is taken off for that.`);
    taxable += round(left * day);
  }

  // Gratuity: every full year counts, and so does a last part of more than six months
  if (settings.gratuity && joined) {
    const months = monthsWorked(joined, lastDay);
    const years = Math.floor(months / 12) + (months % 12 >= 6 ? 1 : 0);
    if (reason === 'terminated') hints.push('Gratuity is left out because they were terminated. It is only lost for misconduct; for any other reason, add it.');
    else if (years) add('gratuity', 'add', 'Gratuity', years * settings.gratuityDays * (salary / settings.gratuityDivisor), `${count(years, 'year')}, ${settings.gratuityDays} days for each`);
    if (years && reason !== 'terminated') hints.push('No tax is taken off gratuity here. Whether it is exempt depends on your gratuity scheme, so ask your tax adviser.');
  }

  // Notice that was not served
  const { noticeDate } = journey.exit || {};
  const probation = employee.probationEndsOn && !employee.confirmedOn;
  if (settings.noticeDays > 0 && ['resigned', 'terminated', 'redundant'].includes(reason)) {
    if (!noticeDate) hints.push('The date notice was given is not filled in under Offboarding, so notice pay is not worked out.');
    else if (probation) hints.push('They were still on probation, so notice pay is not worked out. Check their contract.');
    else {
      const missing = Math.max(settings.noticeDays - (daysBetween(noticeDate, lastDay) - 1), 0);
      const amount = round(missing * day);
      add('notice', reason === 'resigned' ? 'take' : 'add', reason === 'resigned' ? 'Notice not served' : 'Pay instead of notice', amount, `${count(missing, 'day')} of ${settings.noticeDays}`);
      if (reason !== 'resigned') taxable += amount;
      if (missing && reason === 'terminated') hints.push('Pay instead of notice is not due after a dismissal for misconduct. Take the line out if that was the reason.');
    }
  }

  // Corrections of earlier salaries that never reached one
  const corrections = await waitingAdjustments({ owner, employee: employee._id, currency: 'PKR' });
  corrections.forEach((c) => {
    add('other', c.side, c.side === 'add' ? `Correction for ${monthName(c.month)}` : `Paid too much in ${monthName(c.month)}`, c.amount);
    taxable += c.side === 'add' ? c.amount : -c.amount;
  });

  // What they owe
  const loans = await loansOf(owner, { employees: [employee._id], planned: true });
  loans.filter((l) => l.left > 0).forEach((l) => add('loan', 'take', l.kind === 'loan' ? 'Loan still to repay' : 'Advance still to repay', l.left, `${money(l.repaid)} of ${money(l.amount)} repaid`));
  add('tax', 'take', 'Income tax', await lastTax({ settings, employee, month, joined, salary, taxable, inSheet: !!paidHere, hints }), 'On salary, leave and notice pay');
  const { eobi, eobiEmployer } = paidHere || !pay ? { eobi: 0, eobiEmployer: 0 } : eobiOf(settings);
  add('eobi', 'take', 'EOBI', eobi);

  const [assets, requests] = await Promise.all([
    EmployeeAsset.find({ employee: employee._id, returnedOn: null }).select('name').lean(),
    ExpenseRequest.find({ owner, employee: employee._id, status: 'approved', expense: { $ne: null } }).select('title expense').lean(),
  ]);
  if (assets.length) hints.push(`Not returned yet: ${assets.map((a) => a.name).join(', ')}.`);
  const unpaid = await Expense.countDocuments({ _id: { $in: requests.map((r) => r.expense) }, status: 'pending' });
  if (unpaid) hints.push(`${count(unpaid, 'approved expense claim')} still to pay. Pay ${unpaid === 1 ? 'it' : 'them'} under Bills, not here.`);

  return { employee: employee._id, employeeName: employee.employeeName, designation: employee.designation, lastDay, basicSalary: salary, lines, hints, eobiEmployer, adjustments: corrections.map((c) => c._id) };
}

// Ticks the matching step on the offboarding list, unless somebody changed or removed it.
async function tickStep(journeyId, what, user) {
  const journey = await Journey.findOneAndUpdate(
    { _id: journeyId, status: 'active', steps: { $elemMatch: { title: SETTLEMENT_STEPS[what], doneAt: null } } },
    { $set: { 'steps.$.doneAt': new Date(), 'steps.$.doneBy': user._id } },
    { new: true },
  );
  if (journey) await closeIfDone(journey, user);
}

module.exports = { calculate, monthsWorked, tickStep };
