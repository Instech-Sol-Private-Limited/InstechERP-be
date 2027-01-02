// Attendance corrections: reading what an employee asks for, and changing the day once it is approved.
const Attendance = require('../models/Attendance');
const AttendanceCorrection = require('../models/AttendanceCorrection');
const Employee = require('../models/Employee');
const LeaveRequest = require('../models/LeaveRequest');
const Payroll = require('../models/Payroll');
const { addDays, companyTimeToDate, isDateKey } = require('./calendar');
const { fail } = require('./hr/access');
const { readLink } = require('./links');
const { officeFor } = require('./officeLocation');
const { recordPunches } = require('./punches');
const { countedDay } = require('./timesheet');
const { momentOf } = require('./holidays');
const { shiftFor, shiftMoment } = require('./shifts');

const LONGEST = 18 * 60 * 60 * 1000;
const FREE = 'device'; // a broken device is not the employee's fault, so it does not count
const KEPT = ['status', 'checkIn', 'checkOut', 'lateMinutes', 'source', 'note', 'leaveRequest', 'markedBy', 'correction'];
const snapshot = (row) => (row ? Object.fromEntries(KEPT.map((k) => [k, row[k] ?? null]).map(([k, v]) => [k, k === 'note' ? v || '' : v])) : {});

async function rulesFor(owner) {
  const { correctionDays, correctionLimit } = await officeFor(owner);
  return { correctionDays, correctionLimit };
}

const usedIn = (employee, month) => AttendanceCorrection.countDocuments({ employee, date: { $gte: `${month}-01`, $lte: `${month}-31` }, reason: { $ne: FREE }, status: { $in: ['pending', 'approved'] } });

// The moment the clock showed `time` on this working day. A night shift reaches into the next calendar day.
function momentOn(shift, date, time) {
  const first = companyTimeToDate(`${date}T${time}:00`);
  return shiftMoment(shift, first).date < date ? companyTimeToDate(`${addDays(date, 1)}T${time}:00`) : first;
}

const isTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

async function readCorrection(employee, body) {
  const { date, reason, checkIn, checkOut } = body;
  if (!isDateKey(date)) throw fail(400, 'Choose a day.');
  if (!isTime(checkIn) || !isTime(checkOut)) throw fail(400, 'Enter when you came and when you left.');
  const [shift, rules] = await Promise.all([shiftFor(employee), rulesFor(employee.owner)]);
  const today = shiftMoment(shift).date;
  if (date >= today) throw fail(400, 'You can correct a day once it is over.');
  if (employee.dateOfJoining && date < employee.dateOfJoining.toISOString().slice(0, 10)) throw fail(400, 'This day is before you joined.');
  if (date < addDays(today, -rules.correctionDays)) throw fail(400, `You can ask for a correction up to ${rules.correctionDays} days back. Ask HR about an older day.`);
  const from = momentOn(shift, date, checkIn);
  let to = momentOn(shift, date, checkOut);
  if (to <= from) to = companyTimeToDate(`${addDays(date, 1)}T${checkOut}:00`);
  if (to <= from || to - from > LONGEST) throw fail(400, 'The time you left must be after the time you came.');
  if (to > new Date()) throw fail(400, 'These times are in the future.');
  if (reason !== FREE && rules.correctionLimit && (await usedIn(employee._id, date.slice(0, 7))) >= rules.correctionLimit) throw fail(409, `You have used all ${rules.correctionLimit} corrections for this month. Ask HR about this day.`);
  if (['other', 'wrong_status', 'client_visit'].includes(reason) && !String(body.note || '').trim()) throw fail(400, 'Describe what happened.');
  const before = snapshot(await Attendance.findOne({ employee: employee._id, date }).lean());
  return { date, reason, checkIn: from, checkOut: to, halfDay: body.halfDay === true, note: body.note || '', link: readLink(body.link), before };
}

// Whether the salary for that month was made with this day taken off.
async function payEffect(correction, before, wasAbsent) {
  const salary = await Payroll.findOne({ employee: correction.employee, month: correction.date.slice(0, 7) }).select('deductions absentDays unpaidLeaves').lean();
  if (!salary) return { salaryMade: false, state: 'none' };
  const unpaidLeave = before.leaveRequest && (await LeaveRequest.exists({ _id: before.leaveRequest, type: 'unpaid' }));
  const cut = salary.deductions > 0 && ((wasAbsent && salary.absentDays > 0) || (unpaidLeave && salary.unpaidLeaves > 0));
  return { salaryMade: true, state: cut ? 'waiting' : 'none' };
}

// Changes the day. The scans of the device stay as they are, in Punch.
async function applyCorrection(correction, user) {
  const employee = await Employee.findOne({ _id: correction.employee, owner: correction.owner }).select('owner shift deviceUserId worksRemotely').lean();
  if (!employee) throw fail(409, 'This employee record no longer exists.');
  const row = (await Attendance.findOne({ employee: employee._id, date: correction.date })) || new Attendance({ owner: correction.owner, employee: employee._id, date: correction.date });
  const before = snapshot(row.isNew ? null : row.toObject());
  // Also a day that only counted as absent because a scan was missing.
  const { status } = await countedDay(employee, correction.date, row.isNew ? null : before);
  const { lateMinutes } = await momentOf(employee.owner, await shiftFor(employee), correction.checkIn);
  const late = correction.halfDay ? 0 : lateMinutes;
  row.set({ status: correction.halfDay ? 'half_day' : late ? 'late' : 'present', checkIn: correction.checkIn, checkOut: correction.checkOut, lateMinutes: late, source: 'correction', leaveRequest: null, markedBy: user._id, correction: correction._id });
  await row.save();
  await AttendanceCorrection.updateOne({ _id: correction._id }, { $set: { before, pay: await payEffect(correction, before, status === 'absent') } });
}

// Puts the day back the way it was.
async function undoCorrection(correction) {
  const row = await Attendance.findOne({ employee: correction.employee, date: correction.date });
  if (row && (row.source !== 'correction' || String(row.correction) !== String(correction._id))) throw fail(409, 'This day was changed again after the correction. Change it under Attendance instead.');
  const { before } = correction;
  const gone = before.leaveRequest && !(await LeaveRequest.exists({ _id: before.leaveRequest, status: 'approved' }));
  if (row && (before.status === 'no_record' || gone)) await row.deleteOne();
  else if (row) await row.set(Object.fromEntries(KEPT.map((k) => [k, before[k]]))).save();
  const employee = await Employee.findById(correction.employee).lean();
  // Scans may have come in while the day was protected.
  if (employee) await recordPunches(employee, correction.checkIn, correction.checkOut);
}

module.exports = { applyCorrection, momentOn, readCorrection, rulesFor, undoCorrection, usedIn };
