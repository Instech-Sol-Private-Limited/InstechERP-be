// HR side of attendance and leave.
const express = require('express');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const LeaveRequest = require('../models/LeaveRequest');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');
const { adoptOldLeave, answering, canDecide, canWithdraw, decide, isWaitingFor } = require('../utils/approvals');
const { officeFor } = require('../utils/officeLocation');
const { TYPES, allowanceFor, leaveBalances, withBalance } = require('../utils/leave');
const { addCounted, monthlyTimesheet } = require('../utils/timesheet');
const { RULES, changeRules } = require('../utils/attendanceRules');
const { todayKey, isDateKey, isMonthKey } = require('../utils/calendar');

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
    const rows = await Attendance.find(filter).populate('employee', `${EMPLOYEE_FIELDS} owner shift`).sort('-date').lean();
    res.json({ success: true, data: await addCounted(req.companyOwnerId, rows) });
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
    const employees = await Employee.find({ owner: req.companyOwnerId, status: 'active' }).select(`${EMPLOYEE_FIELDS} owner shift dateOfJoining deviceUserId worksRemotely`).sort('employeeName').lean();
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
    const employee = await Employee.findOne({ _id: req.params.employee, owner: req.companyOwnerId }).select('employeeName owner shift dateOfJoining deviceUserId worksRemotely').lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    res.json({ success: true, data: { employeeName: employee.employeeName, ...(await monthlyTimesheet(employee, month)) } });
  } catch (err) { next(err); }
});

const visibleOffice = ({ officeOnly, latitude, longitude, radius }) => ({ officeOnly, latitude, longitude, radius });

attendance.get('/office', async (req, res, next) => {
  try {
    res.json({ success: true, data: visibleOffice(await officeFor(req.companyOwnerId)) });
  } catch (err) { next(err); }
});

attendance.put('/office', restrictTo('superadmin', 'hr'), async (req, res, next) => {
  try {
    const office = await officeFor(req.companyOwnerId);
    ['officeOnly', 'latitude', 'longitude', 'radius'].forEach((k) => { if (req.body[k] !== undefined) office[k] = req.body[k]; });
    if (office.officeOnly && (office.latitude === null || office.longitude === null)) return res.status(400).json({ success: false, message: 'Set the office location first.' });
    office.updatedBy = req.user._id;
    await office.save();
    res.json({ success: true, data: visibleOffice(office) });
  } catch (err) { next(err); }
});

const visibleRules = (setting) => Object.fromEntries(RULES.map((k) => [k, setting[k]]));

attendance.get('/rules', async (req, res, next) => {
  try {
    res.json({ success: true, data: visibleRules(await officeFor(req.companyOwnerId)) });
  } catch (err) { next(err); }
});

attendance.put('/rules', restrictTo('superadmin', 'hr'), async (req, res, next) => {
  try {
    const setting = changeRules(await officeFor(req.companyOwnerId), req.body);
    setting.updatedBy = req.user._id;
    await setting.save();
    res.json({ success: true, data: visibleRules(setting) });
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
    await adoptOldLeave(req.companyOwnerId);
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (employee) filter.employee = employee;
    const rows = await LeaveRequest.find(filter).populate('employee', `${EMPLOYEE_FIELDS} manager`).populate('reviewedBy', 'name').populate('steps.by', 'name').sort('-createdAt').lean();
    const staff = await answering(req.companyOwnerId);
    res.json({ success: true, data: (await withBalance(req.companyOwnerId, rows)).map((l) => ({ ...l, forYou: isWaitingFor(req.user, l, l.employee, staff), canDecide: canDecide(req.user, l, l.employee), canWithdraw: canWithdraw(req.user, 'leave', l) })) });
  } catch (err) { next(err); }
});

// What everybody has left this year, and how many days there are.
leaves.get('/balances', async (req, res, next) => {
  try {
    const allowance = await allowanceFor(req.companyOwnerId);
    const employees = await Employee.find({ owner: req.companyOwnerId, status: 'active' }).select(EMPLOYEE_FIELDS).sort('employeeName').lean();
    const balances = await leaveBalances(req.companyOwnerId, employees.map((e) => e._id), { allowance });
    res.json({ success: true, data: { year: todayKey().slice(0, 4), allowance, rows: employees.map((e) => ({ ...e, balance: balances.get(String(e._id)) })) } });
  } catch (err) { next(err); }
});

leaves.put('/allowance', restrictTo('superadmin', 'hr'), async (req, res, next) => {
  try {
    const setting = await officeFor(req.companyOwnerId);
    for (const type of TYPES) {
      const value = req.body[type];
      if (value === undefined) continue;
      if (value !== '' && value !== null && !(Number.isInteger(Number(value)) && Number(value) >= 0)) return res.status(400).json({ success: false, message: 'Enter whole days, or leave it empty.' });
      setting.set(`leave.${type}`, value === '' || value === null ? null : Number(value));
    }
    setting.updatedBy = req.user._id;
    await setting.save();
    res.json({ success: true, data: await allowanceFor(req.companyOwnerId) });
  } catch (err) { next(err); }
});

leaves.patch('/:id/review', async (req, res, next) => {
  try {
    const data = await decide({ kind: 'leave', id: req.params.id, owner: req.companyOwnerId, user: req.user, decision: req.body.status, comment: req.body.comment || '' });
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

module.exports = { attendance, leaves };
