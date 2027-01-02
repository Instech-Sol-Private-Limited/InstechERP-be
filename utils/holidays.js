// Company holidays, and the days somebody is expected at work.
const Holiday = require('../models/Holiday');
const { addDays, workingDays } = require('./calendar');
const { shiftMoment, workingDaysOf } = require('./shifts');

// Every holiday from `from` to `to`, as a map of day to name.
async function holidaysBetween(owner, from, to) {
  const rows = await Holiday.find({ owner, startDate: { $lte: to }, endDate: { $gte: from } }).select('name startDate endDate').lean();
  const days = new Map();
  for (const h of rows) for (let day = h.startDate < from ? from : h.startDate; day <= h.endDate && day <= to; day = addDays(day, 1)) days.set(day, h.name);
  return days;
}

// The days from `from` to `to` that are on the shift and not a holiday.
async function daysAtWork(owner, shift, from, to) {
  const holidays = await holidaysBetween(owner, from, to);
  return workingDays(from, to, workingDaysOf(shift)).filter((day) => !holidays.has(day));
}

// shiftMoment, but nobody is late on a holiday.
async function momentOf(owner, shift, time) {
  const moment = shiftMoment(shift, time);
  if (moment.lateMinutes && (await holidaysBetween(owner, moment.date, moment.date)).size) moment.lateMinutes = 0;
  return moment;
}

// The holiday that is on or comes next within a month, or null.
const nextHoliday = (owner, today) => Holiday.findOne({ owner, endDate: { $gte: today }, startDate: { $lte: addDays(today, 30) } }).sort('startDate').select('name startDate endDate confirmed').lean();

module.exports = { daysAtWork, holidaysBetween, momentOf, nextHoliday };
