const Shift = require('../models/Shift');
const { localClock } = require('./calendar');

const MINUTE = 60 * 1000;
const DAY = 24 * 60;
const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5]; // until HR sets up a shift

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const dayOf = (date) => date.toISOString().slice(0, 10);

// The employee's own shift, otherwise the company default, otherwise null.
async function shiftFor(employee) {
  const own = employee?.shift ? await Shift.findOne({ _id: employee.shift, owner: employee.owner }).lean() : null;
  return own || (employee ? Shift.findOne({ owner: employee.owner, isDefault: true }).lean() : null);
}

const workingDaysOf = (shift) => shift?.workingDays || DEFAULT_WORKING_DAYS;

// Minutes from start to end, across midnight if needed.
const shiftLength = (shift) => (toMinutes(shift.endTime) - toMinutes(shift.startTime) + DAY) % DAY || DAY;

// Which working day "now" belongs to, and how late a check-in now would be.
// A day runs from halfway through the break before the shift until the same time next
// day, so a 21:00-05:00 shift, or overtime past midnight, stays on the day it started.
function shiftMoment(shift, now = new Date()) {
  const clock = localClock(now);
  if (!shift) return { date: dayOf(clock), lateMinutes: 0 };
  const start = toMinutes(shift.startTime);
  const length = shiftLength(shift);
  const dayBegins = start - Math.floor((DAY - length) / 2);
  const date = dayOf(new Date(clock.getTime() - dayBegins * MINUTE));
  const startsAt = new Date(`${date}T00:00:00.000Z`).getTime() + start * MINUTE;
  const minutesAfterStart = Math.floor((clock.getTime() - startsAt) / MINUTE);
  const isWorkingDay = shift.workingDays.includes(new Date(`${date}T00:00:00.000Z`).getUTCDay());
  const late = isWorkingDay && minutesAfterStart > shift.graceMinutes;
  return { date, lateMinutes: late ? minutesAfterStart : 0 };
}

module.exports = { shiftFor, workingDaysOf, shiftLength, shiftMoment };
