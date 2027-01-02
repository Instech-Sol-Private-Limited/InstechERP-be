// Employee self-service. Everything here is limited to the signed-in employee's own
// records. Pay is only returned by portalRequests.js, for their own approved salaries.
const express = require('express');
const router = express.Router();
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const ProjectAssignment = require('../models/ProjectAssignment');
const PerformanceReview = require('../models/PerformanceReview');
const { protect } = require('../middleware/auth');
const { startApproval } = require('../utils/approvals');
const { requestEvent, waitingEvent } = require('../utils/recordEvents');
const { leaveBalances } = require('../utils/leave');
const { withScore } = require('../utils/performance');
const { shiftFor, shiftMoment } = require('../utils/shifts');
const { daysAtWork, momentOf, nextHoliday } = require('../utils/holidays');
const { requiredOffice, locationProblem } = require('../utils/officeLocation');
const { monthlyTimesheet } = require('../utils/timesheet');
const { todayKey, isDateKey, isMonthKey } = require('../utils/calendar');

// Staff such as managers can use it too, once their login is linked to their employee record.
router.use(protect, async (req, res, next) => {
  try {
    if (req.user.employee && await Employee.exists({ _id: req.user.employee, owner: req.companyOwnerId, status: 'active' })) return next();
    res.status(403).json({ success: false, message: 'Your login is not linked to an employee record.' });
  } catch (err) { next(err); }
});

const mine = (req) => ({ owner: req.companyOwnerId, employee: req.user.employee });
const myShift = async (req) => shiftFor(await Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId }).select('owner shift').lean());

router.get('/', async (req, res, next) => {
  try {
    const shift = await myShift(req);
    const today = shiftMoment(shift).date;
    const [profile, attendanceToday, pendingLeaves, approvedLeaves, assignments, balances, holiday] = await Promise.all([
      Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId }).select('employeeName email contactNumber designation department supervisor manager workLocation dateOfJoining deviceUserId worksRemotely owner').populate('manager', 'name').lean(),
      Attendance.findOne({ ...mine(req), date: today }).lean(),
      LeaveRequest.countDocuments({ ...mine(req), status: 'pending' }),
      LeaveRequest.find({ ...mine(req), status: 'approved', startDate: { $gte: `${today.slice(0, 4)}-01-01`, $lte: `${today.slice(0, 4)}-12-31` } }).select('type days').lean(),
      ProjectAssignment.countDocuments({ ...mine(req), status: 'active' }),
      leaveBalances(req.companyOwnerId, [req.user.employee], { year: today.slice(0, 4) }),
      nextHoliday(req.companyOwnerId, today),
    ]);
    const { deviceUserId, worksRemotely, owner, ...details } = profile;
    const usesDevice = !!deviceUserId && !worksRemotely;
    const needsLocation = !usesDevice && !!(await requiredOffice({ owner, worksRemotely }));
    const leaveDaysByType = {};
    approvedLeaves.forEach((l) => { leaveDaysByType[l.type] = (leaveDaysByType[l.type] || 0) + l.days; });
    res.json({
      success: true,
      data: { today, usesDevice, needsLocation, shift: shift && { name: shift.name, startTime: shift.startTime, endTime: shift.endTime, workingDays: shift.workingDays, graceMinutes: shift.graceMinutes, kind: shift.kind, workMinutes: shift.workMinutes }, holiday, profile: details, attendanceToday, pendingLeaves, leaveDaysThisYear: approvedLeaves.reduce((s, l) => s + l.days, 0), leaveDaysByType, leaveBalance: balances.get(String(req.user.employee)), activeAssignments: assignments },
    });
  } catch (err) { next(err); }
});

router.get('/timesheet', async (req, res, next) => {
  try {
    const month = req.query.month || todayKey().slice(0, 7);
    if (!isMonthKey(month)) return res.status(400).json({ success: false, message: 'Month must be YYYY-MM.' });
    const employee = await Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId }).select('owner shift dateOfJoining deviceUserId worksRemotely').lean();
    res.json({ success: true, data: await monthlyTimesheet(employee, month) });
  } catch (err) { next(err); }
});

// Employees on the attendance device clock in there, and the others at the office when the company
// asks for that. Someone who works remotely can use the portal from anywhere.
const mayClockHere = async (req, res, next) => {
  try {
    const employee = await Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId }).select('owner deviceUserId worksRemotely').lean();
    if (employee.deviceUserId && !employee.worksRemotely) return res.status(409).json({ success: false, message: 'Your attendance comes from the attendance device.' });
    const office = await requiredOffice(employee);
    const problem = office && locationProblem(office, req.body);
    if (problem) return res.status(403).json({ success: false, message: problem });
    next();
  } catch (err) { next(err); }
};

router.post('/attendance/check-in', mayClockHere, async (req, res, next) => {
  try {
    const now = new Date();
    const { date, lateMinutes } = await momentOf(req.companyOwnerId, await myShift(req), now);
    const existing = await Attendance.findOne({ ...mine(req), date });
    if (existing?.checkIn) return res.status(409).json({ success: false, message: 'You have already checked in today.' });
    if (existing) return res.status(409).json({ success: false, message: `HR has already marked you as ${existing.status.replace('_', ' ')} today. Please contact HR.` });
    const row = await Attendance.create({ ...mine(req), date, status: lateMinutes ? 'late' : 'present', lateMinutes, checkIn: now, markedBy: req.user._id });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'You have already checked in today.' });
    next(err);
  }
});

router.post('/attendance/check-out', mayClockHere, async (req, res, next) => {
  try {
    // The latest open check-in, so a shift that passes midnight can still be closed.
    const row = await Attendance.findOne({ ...mine(req), checkIn: { $gte: new Date(Date.now() - 18 * 60 * 60 * 1000) }, checkOut: null }).sort('-date');
    if (!row) return res.status(409).json({ success: false, message: 'There is no open check-in to close.' });
    row.checkOut = new Date();
    await row.save();
    res.json({ success: true, data: row });
  } catch (err) { next(err); }
});

router.get('/leaves', async (req, res, next) => {
  try {
    const leaves = await LeaveRequest.find(mine(req)).populate('reviewedBy', 'name').populate('steps.by', 'name').sort('-startDate').lean();
    res.json({ success: true, data: leaves });
  } catch (err) { next(err); }
});

router.post('/leaves', async (req, res, next) => {
  try {
    const { type, startDate, endDate, reason } = req.body;
    if (!isDateKey(startDate) || !isDateKey(endDate)) return res.status(400).json({ success: false, message: 'Start and end date are required.' });
    if (endDate < startDate) return res.status(400).json({ success: false, message: 'End date cannot be before start date.' });
    if (new Date(endDate) - new Date(startDate) > 366 * 86400000) return res.status(400).json({ success: false, message: 'A leave request cannot be longer than a year.' });
    const days = (await daysAtWork(req.companyOwnerId, await myShift(req), startDate, endDate)).length;
    if (!days) return res.status(400).json({ success: false, message: 'None of these dates are working days for you.' });
    const overlap = await LeaveRequest.exists({ ...mine(req), status: { $in: ['pending', 'approved'] }, startDate: { $lte: endDate }, endDate: { $gte: startDate } });
    if (overlap) return res.status(409).json({ success: false, message: 'You already have a leave request for some of these dates.' });
    const employee = await Employee.findById(req.user.employee).select('employeeName manager').lean();
    const leave = await LeaveRequest.create({ ...mine(req), type, startDate, endDate, days, reason, ...(await startApproval('leave', req.companyOwnerId, { employee, requester: req.user })) });
    const about = { owner: req.companyOwnerId, actor: req.user._id, employee };
    requestEvent('leave', 'requested', leave, about);
    waitingEvent('leave', leave, about);
    res.status(201).json({ success: true, data: leave });
  } catch (err) { next(err); }
});

router.patch('/leaves/:id/cancel', async (req, res, next) => {
  try {
    if (!(await LeaveRequest.exists({ _id: req.params.id, ...mine(req) }))) return res.status(404).json({ success: false, message: 'Leave request not found.' });
    const leave = await LeaveRequest.findOneAndUpdate({ _id: req.params.id, ...mine(req), status: 'pending' }, { $set: { status: 'cancelled', stage: null } }, { new: true });
    if (!leave) return res.status(409).json({ success: false, message: 'Only pending requests can be cancelled. Please contact HR.' });
    res.json({ success: true, data: leave });
  } catch (err) { next(err); }
});

router.use('/work', require('./portalWork'));
router.use('/', require('./portalRequests'));

// Only the months the manager chose to share.
router.get('/performance', async (req, res, next) => {
  try {
    const reviews = await PerformanceReview.find({ ...mine(req), shared: true }).select('month rating comment results').sort('-month').limit(12).lean();
    res.json({ success: true, data: reviews.map(withScore) });
  } catch (err) { next(err); }
});

module.exports = router;
