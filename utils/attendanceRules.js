// How a recorded day is counted: early leave, overtime, holidays, and scans that are missing. What was recorded is never
// changed here, so turning a rule off brings the day back as it was.
const { todayKey } = require('./calendar');
const { isFlexible, isShiftDay, minutesInto, shiftSpan, workedMinutes } = require('./shifts');

const MINUTES = ['earlyLeaveMinutes', 'overtimeAfterMinutes'];
const ABSENCE = ['noRecordAbsent', 'missingCheckOutAbsent'];
const RULES = [...MINUTES, ...ABSENCE, ...ABSENCE.map((k) => `${k}Since`)];

// A rule about absence counts from the day it is turned on, so no month that is already paid changes.
function changeRules(setting, body = {}) {
  for (const key of MINUTES) if (body[key] !== undefined) setting[key] = body[key] === '' || body[key] === null ? null : body[key];
  for (const key of ABSENCE) {
    if (typeof body[key] !== 'boolean' || body[key] === setting[key]) continue;
    setting[key] = body[key];
    setting[`${key}Since`] = body[key] ? todayKey() : '';
  }
  return setting;
}

const applies = (rules, key, date) => !!rules[key] && date >= (rules[`${key}Since`] || '');

// `row` is the recorded day, or null. `onDevice` says that a day without any scan means they were not there.
function countDay({ row, date, shift, rules, holiday, today, onDevice }) {
  const isWorkingDay = isShiftDay(shift, date) && !holiday;
  const over = date < today;
  const day = {
    status: row?.status || (holiday ? 'holiday' : 'no_record'),
    why: '', // the missing scan that made the day count as absent
    isWorkingDay,
    minutes: workedMinutes(shift, date, row?.checkIn, row?.checkOut),
    lateMinutes: row?.lateMinutes || 0,
    earlyMinutes: 0,
    overtimeMinutes: 0,
    missingCheckIn: over && !row?.checkIn && !!row?.checkOut,
    missingCheckOut: over && !!row?.checkIn && !row.checkOut,
  };
  if (holiday && row) {
    if (row.status === 'late') day.status = 'present';
    if (['leave', 'absent'].includes(row.status)) day.status = 'holiday';
    day.lateMinutes = 0;
  }
  if (!isWorkingDay || !over) return day;
  if (!row) {
    if (onDevice && applies(rules, 'noRecordAbsent', date)) Object.assign(day, { status: 'absent', why: 'no_check_in' });
    return day;
  }
  // HR and approved corrections have the last word.
  if (!['present', 'late'].includes(row.status)) return day;
  if (!['hr', 'correction'].includes(row.source)) {
    if (day.missingCheckIn && applies(rules, 'noRecordAbsent', date)) day.why = 'no_check_in';
    if (day.missingCheckOut && applies(rules, 'missingCheckOutAbsent', date)) day.why = 'no_check_out';
    if (day.why) return Object.assign(day, { status: 'absent', lateMinutes: 0 });
  }
  if (!shift || !row.checkOut) return day;
  const extra = isFlexible(shift) ? (row.checkIn ? day.minutes - shift.workMinutes : 0) : minutesInto(shift, date, row.checkOut) - shiftSpan(shift);
  if (rules.overtimeAfterMinutes != null && extra > 0 && extra >= rules.overtimeAfterMinutes) day.overtimeMinutes = extra;
  if (rules.earlyLeaveMinutes != null && !isFlexible(shift) && -extra > rules.earlyLeaveMinutes) day.earlyMinutes = -extra;
  return day;
}

module.exports = { ABSENCE, MINUTES, RULES, changeRules, countDay };
