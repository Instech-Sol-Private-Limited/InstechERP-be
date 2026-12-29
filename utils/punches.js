// Turns device punches into attendance: the first punch of a working day is the check-in
// and the last one is the check-out.
const Attendance = require('../models/Attendance');
const Punch = require('../models/Punch');
const { shiftFor, shiftMoment } = require('./shifts');

const HOUR = 60 * 60 * 1000;
const REPEAT = 5 * 60 * 1000; // a second scan this soon after the first is not a check-out

async function saveDay(employee, shift, date, times) {
  const first = times[0];
  const last = times[times.length - 1];
  const checkOut = last - first > REPEAT ? last : null;
  const row = (await Attendance.findOne({ employee: employee._id, date })) || new Attendance({ owner: employee.owner, employee: employee._id, date, source: 'device' });
  // Keep a wider time that is already there, such as a portal check-in from before the device was used.
  if (!row.checkIn || first < row.checkIn) row.checkIn = first;
  if (checkOut && (!row.checkOut || checkOut > row.checkOut)) row.checkOut = checkOut;
  if (row.source !== 'hr' && row.status !== 'leave') {
    row.lateMinutes = shiftMoment(shift, row.checkIn).lateMinutes;
    row.status = row.lateMinutes ? 'late' : 'present';
  }
  await row.save();
}

// Updates attendance from the employee's punches: all of them, or only those around `near`.
async function recordPunches(employee, near) {
  if (!employee.deviceUserId) return;
  const shift = await shiftFor(employee);
  const filter = { owner: employee.owner, personId: employee.deviceUserId };
  if (near) filter.time = { $gte: new Date(near.getTime() - 30 * HOUR), $lte: new Date(near.getTime() + 30 * HOUR) };
  const punches = await Punch.find(filter).select('time').sort('time').lean();
  const days = new Map();
  punches.forEach(({ time }) => {
    const { date } = shiftMoment(shift, time);
    days.set(date, [...(days.get(date) || []), time]);
  });
  const nearDate = near && shiftMoment(shift, near).date;
  for (const [date, times] of days) {
    if (near && date !== nearDate) continue;
    try {
      await saveDay(employee, shift, date, times);
    } catch (err) {
      // Two punches arrived together and both created the day, or changed it at once.
      if (err.code !== 11000 && err.name !== 'VersionError') throw err;
      await saveDay(employee, shift, date, times);
    }
  }
}

// Removes days that came only from the device, for when an employee's device ID was wrong.
const forgetDevicePunches = (employee) => Attendance.deleteMany({ employee: employee._id, source: 'device', status: { $ne: 'leave' } });

module.exports = { recordPunches, forgetDevicePunches };
