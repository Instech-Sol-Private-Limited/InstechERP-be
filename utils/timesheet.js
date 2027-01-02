// A month of attendance for one employee, day by day and in total.
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Shift = require('../models/Shift');
const { countDay } = require('./attendanceRules');
const { workingDays } = require('./calendar');
const { holidaysBetween } = require('./holidays');
const { officeFor } = require('./officeLocation');
const { shiftFor, shiftLength, shiftMoment } = require('./shifts');

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WORKED = ['present', 'late', 'half_day'];

// What it takes to count the days of one employee from `from` to `to`.
async function counterFor(employee, from, to) {
  const [shift, rules, holidays] = await Promise.all([shiftFor(employee), officeFor(employee.owner), holidaysBetween(employee.owner, from, to)]);
  const today = shiftMoment(shift).date;
  let scanned = new Set();
  if (rules.noRecordAbsent) {
    const { deviceUserId, worksRemotely } = employee.deviceUserId === undefined ? (await Employee.findById(employee._id).select('deviceUserId worksRemotely').lean()) || {} : employee;
    // A day without one scan in the whole company says more about the device than about the people.
    if (deviceUserId && !worksRemotely) scanned = new Set(await Attendance.distinct('date', { owner: employee.owner, source: 'device', date: { $gte: from, $lte: to } }));
  }
  const count = (date, row) => countDay({ row, date, shift, rules, holiday: holidays.get(date), today, onDevice: scanned.has(date) });
  return { count, holidays, shift, today };
}

const countedDay = async (employee, date, row) => (await counterFor(employee, date, date)).count(date, row);

async function monthlyTimesheet(employee, month) {
  const [year, number] = month.split('-').map(Number);
  const [firstDay, lastDay] = [`${month}-01`, new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10)];
  const [{ count: countOf, holidays, shift, today }, rows] = await Promise.all([
    counterFor(employee, firstDay, lastDay),
    Attendance.find({ employee: employee._id, date: { $gte: firstDay, $lte: lastDay } }).select('date status source checkIn checkOut lateMinutes note correction').lean(),
  ]);
  const joined = employee.dateOfJoining ? new Date(employee.dateOfJoining).toISOString().slice(0, 10) : '';
  const recorded = new Map(rows.map((r) => [r.date, r]));

  const days = [];
  for (const date of workingDays(firstDay, lastDay, ALL_DAYS)) {
    const row = recorded.get(date);
    const day = countOf(date, row || null);
    const passed = date < today && date >= joined;
    if (!row && !(passed && (day.isWorkingDay || holidays.has(date)))) continue; // days off, days to come, and before they joined
    days.push({ date, ...day, checkIn: row?.checkIn || null, checkOut: row?.checkOut || null, holiday: holidays.get(date) || '', note: row?.note || '', corrected: !!row?.correction });
  }

  const count = (...statuses) => days.filter((d) => statuses.includes(d.status)).length;
  const sum = (key) => days.reduce((total, d) => total + d[key], 0);
  const summary = {
    workedDays: count(...WORKED),
    lateDays: count('late'),
    halfDays: count('half_day'),
    leaveDays: count('leave'),
    absentDays: count('absent'),
    noRecordDays: count('no_record'),
    holidayDays: count('holiday'),
    earlyDays: days.filter((d) => d.earlyMinutes).length,
    correctedDays: days.filter((d) => d.corrected).length,
    missingCheckIns: days.filter((d) => d.missingCheckIn).length,
    missingCheckOuts: days.filter((d) => d.missingCheckOut).length,
    workedMinutes: sum('minutes'),
    lateMinutes: sum('lateMinutes'),
    earlyMinutes: sum('earlyMinutes'),
    overtimeMinutes: sum('overtimeMinutes'),
    // Shift hours for the finished working days, leaving out leave. Null until there is a shift.
    expectedMinutes: shift ? days.filter((d) => d.isWorkingDay && d.date < today && d.status !== 'leave').length * shiftLength(shift) : null,
  };
  return { month, days: days.reverse(), summary };
}

// For a list of recorded days: why a day counts as absent although somebody was there.
async function addCounted(owner, rows) {
  if (!rows.length) return rows;
  const dates = rows.map((r) => r.date).sort();
  const [shifts, rules, holidays] = await Promise.all([Shift.find({ owner }).lean(), officeFor(owner), holidaysBetween(owner, dates[0], dates[dates.length - 1])]);
  const standard = shifts.find((s) => s.isDefault) || null;
  return rows.map((row) => {
    const shift = shifts.find((s) => String(s._id) === String(row.employee?.shift)) || standard;
    return { ...row, why: countDay({ row, date: row.date, shift, rules, holiday: holidays.get(row.date), today: shiftMoment(shift).date }).why };
  });
}

module.exports = { addCounted, countedDay, monthlyTimesheet };
