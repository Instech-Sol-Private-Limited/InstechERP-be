const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Employee = require('../models/Employee');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const Shift = require('../models/Shift');
const { protect, requirePermission, restrictTo } = require('../middleware/auth');
const { recordPunches, forgetDevicePunches } = require('../utils/punches');
const { containsText } = require('../utils/query');
const { canSeeSalaries } = require('../utils/salaryAccess');

// Project managers get the directory only, without salary, bank or identity details.
const DIRECTORY_FIELDS = 'employeeName designation department supervisor workLocation status';
const SAFE_SORT = /^-?(employeeName|designation|department|status|createdAt)$/;

const hideSalary = (user, employee) => {
  const row = employee.toObject ? employee.toObject() : { ...employee };
  if (!canSeeSalaries(user)) delete row.basicSalary;
  return row;
};
const dropSalaryInput = (req, res, next) => {
  if (!canSeeSalaries(req.user)) delete req.body.basicSalary;
  next();
};
const canManage = restrictTo('superadmin', 'admin', 'hr'); // everyone else with access can only view

router.use(protect, requirePermission('employees'));

// An empty shift means the company default.
const checkShift = async (req, res, next) => {
  try {
    if (req.body.shift === undefined) return next();
    req.body.shift = req.body.shift || null;
    if (req.body.shift && !(await Shift.exists({ _id: req.body.shift, owner: req.companyOwnerId }))) return res.status(404).json({ success: false, message: 'Shift not found.' });
    next();
  } catch (err) { next(err); }
};

// One device ID belongs to one employee.
const checkDeviceUser = async (req, res, next) => {
  try {
    if (req.body.deviceUserId === undefined) return next();
    req.body.deviceUserId = String(req.body.deviceUserId || '').trim();
    const filter = { owner: req.companyOwnerId, deviceUserId: req.body.deviceUserId };
    if (req.params.id) filter._id = { $ne: req.params.id };
    const other = req.body.deviceUserId && await Employee.findOne(filter).select('employeeName').lean();
    if (other) return res.status(409).json({ success: false, message: `Device ID ${req.body.deviceUserId} already belongs to ${other.employeeName}.` });
    next();
  } catch (err) { next(err); }
};

router.get('/', async (req, res, next) => {
  try {
    const { status, q, sort = 'employeeName' } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (q) filter.$or = [{ employeeName: containsText(q) }, { designation: containsText(q) }, { department: containsText(q) }];
    const query = Employee.find(filter).sort(canSeeSalaries(req.user) || SAFE_SORT.test(sort) ? sort : 'employeeName').lean();
    if (req.user.role === 'project_manager') query.select(DIRECTORY_FIELDS);
    const employees = await query;
    if (req.user.role === 'project_manager') return res.json({ success: true, data: employees });
    const logins = await User.find({ role: 'employee', employee: { $in: employees.map((e) => e._id) } }).select('employee email status').lean();
    const loginFor = Object.fromEntries(logins.map((l) => [String(l.employee), { email: l.email, status: l.status }]));
    res.json({ success: true, data: employees.map((e) => ({ ...hideSalary(req.user, e), portalAccount: loginFor[e._id] || null })) });
  } catch (err) { next(err); }
});

router.post('/', canManage, dropSalaryInput, checkShift, checkDeviceUser, [body('employeeName').trim().notEmpty().withMessage('Employee name is required')], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const employee = await Employee.create({ ...req.body, owner: req.companyOwnerId });
    if (employee.deviceUserId) await recordPunches(employee);
    res.status(201).json({ success: true, data: hideSalary(req.user, employee) });
  } catch (err) { next(err); }
});

router.patch('/:id', canManage, dropSalaryInput, checkShift, checkDeviceUser, async (req, res, next) => {
  try {
    const allowed = ['employeeName','contactNumber','email','cnic','designation','department','supervisor','workLocation','dateOfJoining','deviceUserId','shift','bankName','bankAccountNumber','bankAccountTitle','basicSalary','status','notes'];
    const updates = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });
    const before = await Employee.findOne({ _id: req.params.id, owner: req.companyOwnerId }).select('deviceUserId').lean();
    const employee = before && await Employee.findOneAndUpdate({ _id: req.params.id, owner: req.companyOwnerId }, updates, { new: true, runValidators: true });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    if (employee.deviceUserId !== (before.deviceUserId || '')) {
      await forgetDevicePunches(employee);
      await recordPunches(employee);
    }
    res.json({ success: true, data: hideSalary(req.user, employee) });
  } catch (err) { next(err); }
});

// Create the employee's portal login, or change its password or status.
router.put('/:id/portal-account', canManage, [
  body('email').optional().isEmail().withMessage('Valid email is required').normalizeEmail(),
  body('password').optional().isString().isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('status').optional().isIn(['active', 'disabled']),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
    const employee = await Employee.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });

    const { email, password, status } = req.body;
    let account = await User.findOne({ role: 'employee', employee: employee._id });
    const created = !account;
    if (!account) {
      if (!email || !password) return res.status(400).json({ success: false, message: 'Email and password are required.' });
      if (employee.status !== 'active') return res.status(409).json({ success: false, message: 'Only active employees can have portal access.' });
      account = new User({ name: employee.employeeName.slice(0, 60), role: 'employee', employee: employee._id, companyOwner: req.companyOwnerId, createdBy: req.user._id });
    }
    if (email && email !== account.email) {
      if (await User.exists({ email })) return res.status(409).json({ success: false, message: 'This email already has an account.' });
      account.email = email;
    }
    if (password) account.password = password;
    if (status) account.status = status;
    await account.save();
    res.status(created ? 201 : 200).json({ success: true, data: { email: account.email, status: account.status } });
  } catch (err) { next(err); }
});

router.delete('/:id', canManage, async (req, res, next) => {
  try {
    const employee = await Employee.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    await Promise.all([
      User.deleteMany({ role: 'employee', employee: employee._id }),
      Attendance.deleteMany({ employee: employee._id }),
      LeaveRequest.deleteMany({ employee: employee._id }),
    ]);
    res.json({ success: true, message: 'Employee deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
