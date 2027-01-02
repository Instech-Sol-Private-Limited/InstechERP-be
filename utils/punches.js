// Turns device punches into attendance: the first punch of a working day is the check-in
// and the last one is the check-out, within the times the shift sets for them.
const Attendance = require('../models/Attendance');
const Punch = require('../models/Punch');
const { momentOf } = require('./holidays');
const { isShiftDay, minutesInto, minutesUntil, shiftFor, shiftMoment } = require('./shifts');

const HOUR = 60 * 60 * 1000;
const REPEAT = 5 * 60 * 1000; // a second scan this soon after the first is not a check-out

const hasWindows = (shift) => !!shift && ['checkInFrom', 'checkInUntil', 'checkOutFrom', 'checkOutUntil'].some((k) => shift[k]);

// Somebody who only scans on the way out has no check-in, and a scan at lunch is not a check-out.
function readScans(shift, date, times) {
  const whole = { checkIn: times[0], checkOut: times[times.length - 1] - times[0] > REPEAT ? times[times.length - 1] : null };
  if (!hasWindows(shift) || !isShiftDay(shift, date)) return whole;
  const after = (time, otherwise) => (time ? minutesUntil(shift, time) : otherwise);
  const between = (from, until) => times.filter((t) => { const m = minutesInto(shift, date, t); return m >= from && m <= until; });
  const coming = between(shift.checkInFrom ? minutesUntil(shift, shift.checkInFrom) - (shift.checkInFrom === shift.startTime ? 0 : 24 * 60) : -Infinity, after(shift.checkInUntil, Infinity));
  const going = between(after(shift.checkOutFrom, -Infinity), after(shift.checkOutUntil, Infinity));
  const checkIn = coming[0] || null;
  const last = going[going.length - 1] || null;
  const checkOut = last && (!checkIn || last - checkIn > REPEAT) ? last : null;
  // Scans that fit neither still show that somebody was there.
  return checkIn || checkOut ? { checkIn, checkOut } : { checkIn: times[0], checkOut: null };
}

async function saveDay(employee, shift, date, times) {
  const { checkIn, checkOut } = readScans(shift, date, times);
  const row = (await Attendance.findOne({ employee: employee._id, date })) || new Attendance({ owner: employee.owner, employee: employee._id, date, source: 'device' });
  if (row.correction) return; // an approved correction stays as it was approved
  if (row.source === 'device') row.set({ checkIn, checkOut }); // the scans of the whole day are here
  else {
    // Keep a wider time that is already there, such as a portal check-in from before the device was used.
    if (checkIn && (!row.checkIn || checkIn < row.checkIn)) row.checkIn = checkIn;
    if (checkOut && (!row.checkOut || checkOut > row.checkOut)) row.checkOut = checkOut;
  }
  if (row.source !== 'hr' && row.status !== 'leave') {
    row.lateMinutes = row.checkIn ? (await momentOf(employee.owner, shift, row.checkIn)).lateMinutes : 0;
    row.status = row.lateMinutes ? 'late' : 'present';
  }
  await row.save();
}

// Updates attendance from the employee's punches: all of them, or only the days from `from` to `to`.
async function recordPunches(employee, from, to = from) {
  if (!employee.deviceUserId) return;
  const shift = await shiftFor(employee);
  const filter = { owner: employee.owner, personId: employee.deviceUserId };
  if (from) filter.time = { $gte: new Date(from.getTime() - 30 * HOUR), $lte: new Date(to.getTime() + 30 * HOUR) };
  const punches = await Punch.find(filter).select('time').sort('time').lean();
  const days = new Map();
  punches.forEach(({ time }) => {
    const { date } = shiftMoment(shift, time);
    days.set(date, [...(days.get(date) || []), time]);
  });
  const firstDate = from && shiftMoment(shift, from).date;
  const lastDate = from && shiftMoment(shift, to).date;
  for (const [date, times] of days) {
    if (from && (date < firstDate || date > lastDate)) continue; // may be missing punches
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
