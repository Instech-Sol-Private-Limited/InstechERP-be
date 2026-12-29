// HR side of attendance and leave.
const express = require('express');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const LeaveRequest = require('../models/LeaveRequest');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');
const { shiftFor, workingDaysOf } = require('../utils/shifts');
const { recordPunches } = require('../utils/punches');
const { monthlyTimesheet } = require('../utils/timesheet');
const { todayKey, isDateKey, isMonthKey, workingDays } = require('../utils/calendar');

const attendance = express.Router();
const leaves = express.Router();
[attendance, leaves].forEach((r) => r.use(protect, restrictTo('superadmin', 'admin', 'hr'), requirePermission('employees')));

const EMPLOYEE_FIELDS = 'employeeName designation department';

attendance.get('/', async (req, res, next) => {
  try {
    const { month, date, employee } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (date) {
      if (!isDateKey(date)) return res.status(400).json({ success: false, message: 'Date must be YYYY-MM-DD.' });
      filter.date = date;
    } else {
      const key = month || todayKey().slice(0, 7);
      if (!isMonthKey(key)) return res.status(400).json({ success: false, message: 'Month must be YYYY-MM.' });
      filter.date = { $gte: `${key}-01`, $lte: `${key}-31` };
    }
    if (employee) filter.employee = employee;
    const rows = await Attendance.find(filter).populate('employee', EMPLOYEE_FIELDS).sort('-date').lean();
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

const readMonth = (req) => {
  const month = req.query.month || todayKey().slice(0, 7);
  if (isMonthKey(month)) return month;
  throw Object.assign(new Error('Month must be YYYY-MM.'), { status: 400 });
};

// One line per active employee for the month.
attendance.get('/summary', async (req, res, next) => {
  try {
    const month = readMonth(req);
    const employees = await Employee.find({ owner: req.companyOwnerId, status: 'active' }).select(`${EMPLOYEE_FIELDS} owner shift dateOfJoining`).sort('employeeName').lean();
    const data = await Promise.all(employees.map(async (e) => ({
      employee: { _id: e._id, employeeName: e.employeeName, designation: e.designation, department: e.department },
      ...(await monthlyTimesheet(e, month)).summary,
    })));
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

attendance.get('/timesheet/:employee', async (req, res, next) => {
  try {
    const month = readMonth(req);
    const employee = await Employee.findOne({ _id: req.params.employee, owner: req.companyOwnerId }).select('employeeName owner shift dateOfJoining').lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    res.json({ success: true, data: { employeeName: employee.employeeName, ...(await monthlyTimesheet(employee, month)) } });
  } catch (err) { next(err); }
});

// Mark or correct one employee's day.
attendance.put('/', async (req, res, next) => {
  try {
    const { employee, date, status, note } = req.body;
    if (!isDateKey(date)) return res.status(400).json({ success: false, message: 'Date must be YYYY-MM-DD.' });
    if (date > todayKey()) return res.status(400).json({ success: false, message: 'Attendance cannot be marked for a future date.' });
    if (!employee || !(await Employee.exists({ _id: employee, owner: req.companyOwnerId }))) return res.status(404).json({ success: false, message: 'Employee not found.' });
    const row = (await Attendance.findOne({ employee, date })) || new Attendance({ owner: req.companyOwnerId, employee, date });
    if (status !== undefined) row.status = status;
    if (note !== undefined) row.note = note;
    if (row.status !== 'leave') row.leaveRequest = null;
    if (row.status !== 'late') row.lateMinutes = 0;
    row.source = 'hr';
    row.markedBy = req.user._id;
    await row.save();
    res.json({ success: true, data: row });
  } catch (err) { next(err); }
});

leaves.get('/', async (req, res, next) => {
  try {
    const { status, employee } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (employee) filter.employee = employee;
    const rows = await LeaveRequest.find(filter).populate('employee', EMPLOYEE_FIELDS).populate('reviewedBy', 'name').sort('-createdAt').lean();
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

leaves.patch('/:id/review', async (req, res, next) => {
  try {
    const { status, comment } = req.body;
    if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ success: false, message: 'Status must be approved or rejected.' });
    const leave = await LeaveRequest.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!leave) return res.status(404).json({ success: false, message: 'Leave request not found.' });
    if (leave.status === 'cancelled') return res.status(409).json({ success: false, message: 'The employee cancelled this request.' });
    let days = [];
    if (status === 'approved') {
      // Counted again, because the shift may have changed since the request was made.
      const employee = await Employee.findOne({ _id: leave.employee, owner: req.companyOwnerId }).select('owner shift').lean();
      days = workingDays(leave.startDate, leave.endDate, workingDaysOf(await shiftFor(employee)));
      if (!days.length) return res.status(409).json({ success: false, message: 'None of these dates are working days on the employee\'s current shift.' });
      leave.days = days.length;
    }
    leave.status = status;
    leave.reviewComment = comment || '';
    leave.reviewedBy = req.user._id;
    leave.reviewedAt = new Date();
    await leave.save();

    // Show approved leave in attendance, without touching days that are already recorded.
    if (status === 'approved') {
      const recorded = new Set((await Attendance.find({ employee: leave.employee, date: { $in: days } }).select('date').lean()).map((a) => a.date));
      const rows = days.filter((date) => !recorded.has(date)).map((date) => ({ owner: leave.owner, employee: leave.employee, date, status: 'leave', leaveRequest: leave._id, markedBy: req.user._id }));
      if (rows.length) await Attendance.insertMany(rows);
    } else {
      await Attendance.deleteMany({ leaveRequest: leave._id, status: 'leave' });
      const employee = await Employee.findOne({ _id: leave.employee, owner: req.companyOwnerId }).lean();
      if (employee) await recordPunches(employee); // they may have come in on those days
    }
    res.json({ success: true, data: leave });
  } catch (err) { next(err); }
});

module.exports = { attendance, leaves };
