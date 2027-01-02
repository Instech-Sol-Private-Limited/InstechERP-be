// How long a ticket may take. Only office time counts: the company's usual shift, without holidays.
const Shift = require('../../models/Shift');
const { holidaysBetween } = require('../holidays');
const { addDays, companyTimeToDate, localClock } = require('../calendar');
const { isShiftDay, shiftSpan, workingDaysOf } = require('../shifts');

const MINUTE = 60000;
const NO_SHIFT = { startTime: '09:00', endTime: '18:00' }; // until HR sets one up
const LONGEST = 1500; // days to look ahead, so a wrong target cannot loop forever

// Hours until the first answer and until it is solved. Small agencies promise about this much in working hours:
// dev.to/prateekshaweb/creating-slas-for-website-tech-support, blog.codercops.com/blog/agency-sla-support-contracts-2026
const TARGETS = { urgent: { answer: 1, solve: 8 }, high: { answer: 4, solve: 16 }, normal: { answer: 8, solve: 40 }, low: { answer: 16, solve: 80 } };
const targetsOf = (plan) => Object.fromEntries(Object.entries(TARGETS).map(([priority, usual]) => [priority, { answer: plan?.support?.targets?.[priority]?.answer ?? usual.answer, solve: plan?.support?.targets?.[priority]?.solve ?? usual.solve }]));

async function officeOf(owner) {
  const shift = (await Shift.findOne({ owner, isDefault: true }).lean()) || NO_SHIFT;
  const holidays = await holidaysBetween(owner, '2000-01-01', '2100-01-01');
  const windows = new Map();
  const windowOn = (key) => {
    if (!windows.has(key)) {
      const start = isShiftDay(shift, key) && !holidays.has(key) ? companyTimeToDate(`${key}T${shift.startTime}:00`).getTime() : null;
      windows.set(key, start === null ? null : [start, start + shiftSpan(shift) * MINUTE]);
    }
    return windows.get(key);
  };
  // A night shift of the day before can still be running.
  const firstDay = (moment) => addDays(localClock(new Date(moment)).toISOString().slice(0, 10), -1);

  function between(from, to) {
    let sum = 0;
    for (let key = firstDay(from), last = addDays(firstDay(to), 1); key <= last; key = addDays(key, 1)) {
      const w = windowOn(key);
      if (w) sum += Math.max(Math.min(w[1], to) - Math.max(w[0], from), 0);
    }
    return sum;
  }
  function after(from, time) {
    let left = time;
    for (let key = firstDay(from), n = 0; n < LONGEST; key = addDays(key, 1), n += 1) {
      const w = windowOn(key);
      const start = w && Math.max(w[0], from);
      if (!w || start >= w[1]) continue;
      if (w[1] - start >= left) return start + left;
      left -= w[1] - start;
    }
    return from + time;
  }
  return { between, after, hours: { startTime: shift.startTime, endTime: shift.endTime, workingDays: workingDaysOf(shift) } };
}

// When the first answer, or the solution, is due. `soon` is the last quarter of the time.
function dueFor(what, ticket, targets, office, now = Date.now()) {
  const allowed = targets[ticket.priority][what] * 60 * MINUTE;
  const from = new Date(ticket.createdAt).getTime();
  const stopped = what === 'solve' ? ticket.stops.reduce((s, x) => s + office.between(new Date(x.from).getTime(), x.to ? new Date(x.to).getTime() : now), 0) : 0;
  const due = office.after(from, allowed + stopped);
  return { what, due: new Date(due), late: due <= now, soon: due > now && office.between(now, due) <= allowed / 4 };
}
// What runs now. Nothing does while we wait for the client, and once it is solved.
const clockOf = (ticket, targets, office, now) => (['new', 'in_progress'].includes(ticket.status) ? dueFor(ticket.firstAnswerAt ? 'solve' : 'answer', ticket, targets, office, now) : null);

module.exports = { TARGETS, clockOf, dueFor, officeOf, targetsOf };
