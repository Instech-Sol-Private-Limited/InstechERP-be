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

// Minutes from the start of the shift until the clock shows `time`, across midnight if needed.
const minutesUntil = (shift, time) => (toMinutes(time) - toMinutes(shift.startTime) + DAY) % DAY;
const shiftSpan = (shift) => minutesUntil(shift, shift.endTime) || DAY;
const isFlexible = (shift) => shift?.kind === 'flexible';
const unpaidBreak = (shift) => (shift?.breakStart && shift.breakEnd && shift.breakPaid === false ? [minutesUntil(shift, shift.breakStart), minutesUntil(shift, shift.breakEnd)] : null);

// The minutes of work a day on this shift asks for.
function shiftLength(shift) {
  if (isFlexible(shift)) return shift.workMinutes;
  const pause = unpaidBreak(shift);
  return shiftSpan(shift) - (pause ? Math.max(pause[1] - pause[0], 0) : 0);
}

const isShiftDay = (shift, date) => workingDaysOf(shift).includes(new Date(`${date}T00:00:00.000Z`).getUTCDay());

// Minutes between the start of the shift on `date` and a moment. Negative is before the start.
const minutesInto = (shift, date, moment) => Math.floor((localClock(moment).getTime() - new Date(`${date}T00:00:00.000Z`).getTime()) / MINUTE) - toMinutes(shift.startTime);

// The minutes somebody worked between two moments, without an unpaid break.
function workedMinutes(shift, date, checkIn, checkOut) {
  if (!checkIn || !checkOut) return 0;
  const minutes = Math.max(0, Math.round((checkOut - checkIn) / MINUTE));
  const pause = unpaidBreak(shift);
  if (!pause) return minutes;
  const away = Math.min(minutesInto(shift, date, checkOut), pause[1]) - Math.max(minutesInto(shift, date, checkIn), pause[0]);
  return Math.max(0, minutes - Math.max(away, 0));
}

// Which working day "now" belongs to, and how late a check-in now would be.
// A day runs from halfway through the break before the shift until the same time next
// day, so a 21:00-05:00 shift, or overtime past midnight, stays on the day it started.
function shiftMoment(shift, now = new Date()) {
  const clock = localClock(now);
  if (!shift) return { date: dayOf(clock), lateMinutes: 0 };
  const start = toMinutes(shift.startTime);
  const length = shiftSpan(shift);
  const dayBegins = start - Math.floor((DAY - length) / 2);
  const date = dayOf(new Date(clock.getTime() - dayBegins * MINUTE));
  const minutesAfterStart = minutesInto(shift, date, now);
  const late = !isFlexible(shift) && isShiftDay(shift, date) && minutesAfterStart > shift.graceMinutes;
  return { date, lateMinutes: late ? minutesAfterStart : 0 };
}

module.exports = { isFlexible, isShiftDay, minutesInto, minutesUntil, shiftFor, shiftLength, shiftMoment, shiftSpan, workedMinutes, workingDaysOf };
