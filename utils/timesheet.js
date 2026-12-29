// A month of attendance for one employee, day by day and in total.
const Attendance = require('../models/Attendance');
const { shiftFor, workingDaysOf, shiftLength, shiftMoment } = require('./shifts');
const { workingDays } = require('./calendar');

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WORKED = ['present', 'late', 'half_day'];

async function monthlyTimesheet(employee, month) {
  const [shift, rows] = await Promise.all([
    shiftFor(employee),
    Attendance.find({ employee: employee._id, date: { $gte: `${month}-01`, $lte: `${month}-31` } }).select('date status checkIn checkOut lateMinutes note correction').lean(),
  ]);
  const today = shiftMoment(shift).date;
  const [year, number] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  const joined = employee.dateOfJoining ? new Date(employee.dateOfJoining).toISOString().slice(0, 10) : '';
  const recorded = new Map(rows.map((r) => [r.date, r]));
  const scheduled = workingDaysOf(shift);

  const days = [];
  for (const date of workingDays(`${month}-01`, lastDay, ALL_DAYS)) {
    const row = recorded.get(date);
    const isWorkingDay = scheduled.includes(new Date(`${date}T00:00:00.000Z`).getUTCDay());
    const passed = date < today && date >= joined;
    if (!row && !(isWorkingDay && passed)) continue; // days off, days to come, and before they joined
    const minutes = row?.checkIn && row.checkOut ? Math.max(0, Math.round((row.checkOut - row.checkIn) / 60000)) : 0;
    days.push({
      date,
      status: row?.status || 'no_record',
      isWorkingDay,
      checkIn: row?.checkIn || null,
      checkOut: row?.checkOut || null,
      minutes,
      lateMinutes: row?.lateMinutes || 0,
      missingCheckOut: !!row?.checkIn && !row.checkOut && date < today,
      note: row?.note || '',
      corrected: !!row?.correction,
    });
  }

  const count = (...statuses) => days.filter((d) => statuses.includes(d.status)).length;
  const summary = {
    workedDays: count(...WORKED),
    lateDays: count('late'),
    halfDays: count('half_day'),
    leaveDays: count('leave'),
    absentDays: count('absent'),
    noRecordDays: count('no_record'),
    correctedDays: days.filter((d) => d.corrected).length,
    missingCheckOuts: days.filter((d) => d.missingCheckOut).length,
    workedMinutes: days.reduce((sum, d) => sum + d.minutes, 0),
    lateMinutes: days.reduce((sum, d) => sum + d.lateMinutes, 0),
    // Shift hours for the finished working days, leaving out leave. Null until there is a shift.
    expectedMinutes: shift ? days.filter((d) => d.isWorkingDay && d.date < today && d.status !== 'leave').length * shiftLength(shift) : null,
  };
  return { month, days: days.reverse(), summary };
}

module.exports = { monthlyTimesheet };
