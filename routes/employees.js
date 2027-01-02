const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Employee = require('../models/Employee');
const Training = require('../models/Training');
const User = require('../models/User');
const Designation = require('../models/Designation');
const Attendance = require('../models/Attendance');
const AttendanceCorrection = require('../models/AttendanceCorrection');
const DeskRequest = require('../models/DeskRequest');
const PayAdjustment = require('../models/PayAdjustment');
const Picture = require('../models/Picture');
const PayrollRequest = require('../models/PayrollRequest');
const LeaveRequest = require('../models/LeaveRequest');
const PerformanceReview = require('../models/PerformanceReview');
const Shift = require('../models/Shift');
const EmployeeAsset = require('../models/EmployeeAsset');
const Mailbox = require('../models/Mailbox');
const Journey = require('../models/Journey');
const Settlement = require('../models/Settlement');
const StaffLoan = require('../models/StaffLoan');
const DailyUpdate = require('../models/DailyUpdate');
const DeveloperSkill = require('../models/DeveloperSkill');
const Recognition = require('../models/Recognition');
const Avatar = require('../models/Avatar');
const AvatarMonth = require('../models/AvatarMonth');
const ProjectTask = require('../models/ProjectTask');
const PolicyAcknowledgement = require('../models/PolicyAcknowledgement');
const { forgetRecord } = require('../utils/documents/history');
const { protect, requirePermission, restrictTo } = require('../middleware/auth');
const { recordPunches, forgetDevicePunches } = require('../utils/punches');
const { forgetPeople } = require('../utils/mail/people');
const { containsText } = require('../utils/query');
const { MANAGER_ROLES, PORTAL_ROLES } = require('../utils/roles');
const { canSeeSalaries } = require('../utils/salaryAccess');
const { credentials, followDesignation, giveOneTimePassword, openLogin } = require('../utils/hr/logins');
const { tryEmail } = require('../utils/hr/companyEmail');
const { companyEmailMessage, isCompanyEmail } = require('../utils/security/companyEmail');
const { switchOff } = require('../utils/security/twoStep');
const { tellUsers } = require('../utils/notify');
const { employeeEvent } = require('../utils/recordEvents');

// Project managers get the directory only, without salary, bank or identity details.
const DIRECTORY_FIELDS = 'employeeName designation department supervisor workLocation status';
const SAFE_SORT = /^-?(employeeName|designation|department|status|createdAt)$/;

// For whoever may see salaries. An account number that somebody else could change would send a salary elsewhere.
const PAY_DETAILS = ['basicSalary', 'bankName', 'bankAccountNumber', 'bankAccountTitle', 'cnic'];

const hideSalary = (user, employee) => {
  const row = employee.toObject ? employee.toObject() : { ...employee };
  if (!canSeeSalaries(user)) PAY_DETAILS.forEach((k) => delete row[k]);
  // Where somebody lives and whom to call is for the people who run HR.
  if (user.role === 'accountant') ['address', 'birthday', 'emergencyName', 'emergencyPhone'].forEach((k) => delete row[k]);
  return row;
};
const dropSalaryInput = (req, res, next) => {
  if (!canSeeSalaries(req.user)) PAY_DETAILS.forEach((k) => delete req.body[k]);
  next();
};
const FIELDS = ['employeeName','contactNumber','email','cnic','designation','designationRef','department','supervisor','manager','workLocation','dateOfJoining','deviceUserId','worksRemotely','shift','bankName','bankAccountNumber','bankAccountTitle','basicSalary','status','notes','employmentType','address','birthday','emergencyName','emergencyPhone'];
const pick = (body, keys) => Object.fromEntries(keys.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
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

// The team this person belongs to.
const checkManager = async (req, res, next) => {
  try {
    if (req.body.manager === undefined) return next();
    req.body.manager = req.body.manager || null;
    if (!req.body.manager) return next();
    const manager = await User.findOne({ _id: req.body.manager, companyOwner: req.companyOwnerId, role: { $in: MANAGER_ROLES } }).select('employee').lean();
    if (!manager) return res.status(404).json({ success: false, message: 'Manager not found.' });
    if (req.params.id && String(manager.employee) === req.params.id) return res.status(409).json({ success: false, message: 'Someone cannot be their own manager.' });
    next();
  } catch (err) { next(err); }
};

// The designation is picked from the list. Its name is kept on the employee too.
const checkDesignation = async (req, res, next) => {
  try {
    const before = req.params.id ? await Employee.findOne({ _id: req.params.id, owner: req.companyOwnerId }).select('designationRef').lean() : null;
    if (!req.body.designationRef) {
      // Without one, a developer would get the access everybody had before the list existed.
      if (req.body.designationRef !== undefined && before?.designationRef) return res.status(400).json({ success: false, message: 'Choose a designation.' });
      delete req.body.designationRef;
      if (before?.designationRef) delete req.body.designation;
      return next();
    }
    const designation = await Designation.findOne({ _id: req.body.designationRef, owner: req.companyOwnerId }).lean();
    const kept = String(before?.designationRef) === String(designation?._id);
    if (!designation || (!designation.active && !kept)) return res.status(404).json({ success: false, message: 'Choose a designation from the list.' });
    req.body.designation = designation.name;
    if (!kept) req.newDesignation = designation;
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
    const query = Employee.find(filter).populate('manager', 'name role').sort(canSeeSalaries(req.user) || SAFE_SORT.test(sort) ? sort : 'employeeName').lean();
    if (req.user.role === 'project_manager') query.select(DIRECTORY_FIELDS);
    const employees = await query;
    if (req.user.role === 'project_manager') return res.json({ success: true, data: employees });
    const logins = await User.find({ employee: { $in: employees.map((e) => e._id) } }).select('employee email status role mustChangePassword accessRequest twoStepOn').lean();
    const loginFor = Object.fromEntries(logins.map((l) => [String(l.employee), { email: l.email, status: l.status, role: l.role, waiting: l.accessRequest?.role || null, mustChangePassword: !!l.mustChangePassword, twoStepOn: !!l.twoStepOn, isStaff: !PORTAL_ROLES.includes(l.role) }]));
    res.json({ success: true, data: employees.map((e) => ({ ...hideSalary(req.user, e), portalAccount: loginFor[e._id] || null })) });
  } catch (err) { next(err); }
});

// Everyone who can be put in charge of a team.
router.get('/managers', canManage, async (req, res, next) => {
  try {
    const managers = await User.find({ companyOwner: req.companyOwnerId, role: { $in: MANAGER_ROLES }, status: 'active' }).select('name role').sort('name').lean();
    res.json({ success: true, data: managers });
  } catch (err) { next(err); }
});

router.post('/', canManage, dropSalaryInput, checkShift, checkManager, checkDeviceUser, checkDesignation, [body('employeeName').trim().notEmpty().withMessage('Employee name is required')], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    // `wantedEmail` is { kind: 'new' or 'existing', localPart: the part before the @ }.
    const { wantedEmail } = req.body;
    const added = await Employee.create({ ...pick(req.body, [...FIELDS, 'probationEndsOn']), owner: req.companyOwnerId });
    const { employee, result: companyEmail } = await tryEmail({ employee: added, wanted: wantedEmail, actor: req.user });
    // Without the company email they were meant to get, the login waits: it would be made with a private address.
    const login = companyEmail?.state === 'failed' ? null : await openLogin({ employee, actor: req.user });
    employeeEvent('people.employee_added', employee, { owner: req.companyOwnerId, actor: req.user._id });
    if (employee.deviceUserId) await recordPunches(employee);
    // The answer has the one-time password, which is not kept anywhere.
    res.status(201).json({ success: true, data: { ...hideSalary(req.user, employee), login, companyEmail } });
  } catch (err) { next(err); }
});

router.patch('/:id', canManage, dropSalaryInput, checkShift, checkManager, checkDeviceUser, checkDesignation, async (req, res, next) => {
  try {
    const updates = pick(req.body, FIELDS);
    const before = await Employee.findOne({ _id: req.params.id, owner: req.companyOwnerId }).select('deviceUserId status dateOfJoining').lean();
    const login = before && req.newDesignation ? await followDesignation({ employee: before, designation: req.newDesignation, actor: req.user }) : null;
    const employee = before && await Employee.findOneAndUpdate({ _id: req.params.id, owner: req.companyOwnerId }, updates, { new: true, runValidators: true });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    if (employee.status !== before.status) employeeEvent('people.employee_status_changed', employee, { owner: req.companyOwnerId, actor: req.user._id, data: { status: employee.status, previousStatus: before.status } });
    if (employee.deviceUserId !== (before.deviceUserId || '')) {
      await forgetDevicePunches(employee);
      await recordPunches(employee);
    }
    res.json({ success: true, data: { ...hideSalary(req.user, employee), login } });
  } catch (err) { next(err); }
});

// Create the employee's portal login, or change its email, status or role. `newPassword` makes a one-time password,
// which is in the answer once. The role follows the designation when there is one.
// `twoStepOff` is for somebody who lost the phone and the recovery codes.
router.put('/:id/portal-account', restrictTo('superadmin', 'hr'), [
  body('email').optional().isEmail().withMessage('Valid email is required').normalizeEmail(),
  body('status').optional().isIn(['active', 'disabled']),
  body('role').optional().isIn(PORTAL_ROLES).withMessage('Choose employee, developer or BD'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
    const employee = await Employee.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });

    const { email, status } = req.body;
    if (email && !(await isCompanyEmail(email))) return res.status(400).json({ success: false, message: companyEmailMessage() });
    const role = employee.designationRef ? undefined : req.body.role;
    let account = await User.findOne({ employee: employee._id });
    if (account && !PORTAL_ROLES.includes(account.role)) return res.status(409).json({ success: false, message: 'This person signs in with a staff account. Change it under Accounts.' });
    if (account?.accessRequest?.fresh) return res.status(409).json({ success: false, message: 'This login is waiting for the Operations Manager or the Super Admin.' });
    if (!account) {
      if (!email) return res.status(400).json({ success: false, message: 'Enter the email they sign in with.' });
      if (employee.status !== 'active') return res.status(409).json({ success: false, message: 'Only active employees can have portal access.' });
      if (await User.exists({ email })) return res.status(409).json({ success: false, message: 'This email already has an account.' });
      if (!employee.email) {
        employee.email = email;
        await employee.save();
      }
      const login = await openLogin({ employee, actor: req.user, signInEmail: email });
      if (role && login.state === 'ready' && role !== login.role) {
        await User.updateOne({ employee: employee._id }, { role });
        login.role = role;
      }
      return res.status(201).json({ success: true, data: login });
    }
    if (email && email !== account.email) {
      if (await User.exists({ email })) return res.status(409).json({ success: false, message: 'This email already has an account.' });
      account.email = email;
    }
    if (status) account.status = status;
    if (role) account.role = role;
    const password = req.body.newPassword === true ? giveOneTimePassword(account, employee) : null;
    await account.save();
    if (req.body.twoStepOff === true && account.twoStepOn) {
      await switchOff(account._id);
      await tellUsers(req.companyOwnerId, [account._id], { title: 'Two-step sign-in was turned off for your login', message: `${req.user.name} did this. If you did not ask for it, tell the Operations Manager.`, link: '/portal?tab=account' });
    }
    res.json({ success: true, data: { state: password ? 'ready' : 'changed', status: account.status, ...credentials(account, password) } });
  } catch (err) { next(err); }
});

router.delete('/:id', canManage, async (req, res, next) => {
  try {
    const money = { employee: req.params.id, owner: req.companyOwnerId };
    if ((await StaffLoan.exists(money)) || (await Settlement.exists(money)) || (await PayAdjustment.exists(money))) return res.status(409).json({ success: false, message: 'Accounts has a loan, salary correction or final settlement for this person, so the record has to stay. Set them to inactive instead.' });
    const employee = await Employee.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    const logins = await User.find({ role: { $in: PORTAL_ROLES }, employee: employee._id }).distinct('_id');
    await Promise.all([
      User.deleteMany({ _id: { $in: logins } }),
      forgetPeople(logins),
      Mailbox.deleteMany({ employee: employee._id, people: { $size: 0 } }),
      Picture.deleteMany({ user: { $in: logins } }),
      User.updateMany({ employee: employee._id }, { employee: null }), // a staff login stays
      PerformanceReview.deleteMany({ employee: employee._id }),
      Attendance.deleteMany({ employee: employee._id }),
      LeaveRequest.deleteMany({ employee: employee._id }),
      AttendanceCorrection.deleteMany({ employee: employee._id }),
      PayrollRequest.deleteMany({ employee: employee._id }),
      DeskRequest.deleteMany({ employee: employee._id }),
      Journey.deleteMany({ employee: employee._id }),
      forgetRecord(req.companyOwnerId, employee._id),
      PolicyAcknowledgement.deleteMany({ employee: employee._id }),
      Training.deleteMany({ employee: employee._id }),
      EmployeeAsset.deleteMany({ employee: employee._id }),
      DailyUpdate.deleteMany({ employee: employee._id }),
      DeveloperSkill.deleteMany({ employee: employee._id }),
      Avatar.deleteMany({ person: employee._id }),
      AvatarMonth.deleteMany({ person: employee._id }),
      Recognition.deleteMany({ person: employee._id }),
      ProjectTask.updateMany({ assignee: employee._id }, { assignee: null }),
    ]);
    res.json({ success: true, message: 'Employee deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
