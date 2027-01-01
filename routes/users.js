const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Picture = require('../models/Picture');
const User = require('../models/User');
const Employee = require('../models/Employee');
const Kpi = require('../models/Kpi');
const { forgetPeople } = require('../utils/mail/people');
const Project = require('../models/Project');
const Payment = require('../models/Payment');
const { protect, restrictTo } = require('../middleware/auth');
const { fail, route } = require('../utils/hr/access');
const { answerRequest } = require('../utils/hr/logins');
const { tellUsers } = require('../utils/notify');
const { companyEmailMessage, isCompanyEmail } = require('../utils/security/companyEmail');
const { switchOff } = require('../utils/security/twoStep');
const { STAFF_ROLES, MANAGER_ROLES, isPortalRole } = require('../utils/roles');

router.use(protect, restrictTo('superadmin'));

const ofCompany = (req) => ({ $or: [{ companyOwner: req.companyOwnerId }, { createdBy: req.companyOwnerId }] });
// Only the Super Admin can touch the Super Admin's account.
const isProtected = (req, target) => target.role === 'superadmin' && !target._id.equals(req.user._id);
const teamMessage = (count) => `They still manage ${count} ${count === 1 ? 'person' : 'people'}. Give them another manager first.`;

// Links a staff login to that person's employee record, for their own timesheet and leave.
const checkEmployee = async (req, res, next) => {
  try {
    if (req.body.employee === undefined) return next();
    req.body.employee = req.body.employee || null;
    if (!req.body.employee) return next();
    const employee = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId }).select('manager').lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    if (await User.exists({ employee: employee._id, _id: { $ne: req.params.id } })) return res.status(409).json({ success: false, message: 'This employee already has another login.' });
    if (req.params.id && String(employee.manager) === req.params.id) return res.status(409).json({ success: false, message: 'They cannot be their own manager. Change the manager on the employee record first.' });
    next();
  } catch (err) { next(err); }
};

router.get('/', async (req, res, next) => {
  try {
    const users = await User.find({ $or: [{ _id: req.companyOwnerId }, ...ofCompany(req).$or] }).select('-password').populate({ path: 'accessRequest.by', select: 'name' }).sort('-createdAt');
    res.json({ success: true, data: users });
  } catch (err) { next(err); }
});

router.post('/', checkEmployee, [
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('email').isEmail().withMessage('Valid email is required').normalizeEmail(),
  body('password').isString().isLength({ min: User.MIN_PASSWORD }).withMessage(`Password must be at least ${User.MIN_PASSWORD} characters`),
  body('role').isIn(STAFF_ROLES).withMessage('Choose a staff role. Portal logins are created from the employee record'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
    if (!(await isCompanyEmail(req.body.email))) return res.status(400).json({ success: false, message: companyEmailMessage() });
    const existing = await User.findOne({ email: req.body.email });
    if (existing) return res.status(409).json({ success: false, message: 'Email already registered.' });
    const user = await User.create({ ...Object.fromEntries(['name', 'email', 'password', 'currency', 'role', 'status', 'employee'].filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]])), mustChangePassword: true, companyOwner: req.companyOwnerId, createdBy: req.user._id, permissions: req.body.permissions || undefined });
    res.status(201).json({ success: true, data: user });
  } catch (err) { next(err); }
});

router.patch('/:id', checkEmployee, [
  body('role').optional().isIn(STAFF_ROLES).withMessage('Choose a staff role'),
  body('password').optional({ checkFalsy: true }).isString().isLength({ min: User.MIN_PASSWORD }).withMessage(`Password must be at least ${User.MIN_PASSWORD} characters`),
  body('email').optional({ checkFalsy: true }).isEmail().withMessage('Valid email is required').normalizeEmail(),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
    const target = await User.findOne({ _id: req.params.id, ...ofCompany(req) });
    if (!target) return res.status(404).json({ success: false, message: 'User not found or cannot be edited.' });
    if (isProtected(req, target)) return res.status(403).json({ success: false, message: 'Only the Super Admin can change this account.' });
    if (isPortalRole(target.role) && req.body.role) return res.status(400).json({ success: false, message: 'Create a separate staff account instead of changing an employee login.' });
    if (MANAGER_ROLES.includes(target.role) && req.body.role && !MANAGER_ROLES.includes(req.body.role)) {
      const team = await Employee.countDocuments({ manager: target._id });
      if (team) return res.status(409).json({ success: false, message: teamMessage(team) });
    }
    if (target.accessRequest?.role && (req.body.role || req.body.password || (target.accessRequest.fresh && req.body.status))) return res.status(409).json({ success: false, message: 'Answer the request for this account first.' });
    const allowed = ['name','currency','role','permissions','status'];
    if (!isPortalRole(target.role)) allowed.push('employee');
    allowed.forEach((k) => { if (req.body[k] !== undefined) target[k] = req.body[k]; });
    if (target.isModified('role') && req.body.permissions === undefined) target.permissions = {}; // fall back to the new role's defaults
    if (req.body.email && req.body.email !== target.email) {
      if (!(await isCompanyEmail(req.body.email))) return res.status(400).json({ success: false, message: companyEmailMessage() });
      if (await User.exists({ email: req.body.email })) return res.status(409).json({ success: false, message: 'Email already registered.' });
      target.email = req.body.email;
    }
    if (req.body.password) target.set({ password: req.body.password, mustChangePassword: !target._id.equals(req.user._id), passwordExpiresAt: null });
    await target.save();
    res.json({ success: true, data: target });
  } catch (err) { next(err); }
});

// For somebody who lost the phone and the recovery codes. Your own goes through My account, with a code.
router.post('/:id/two-step-off', route(async (req) => {
  const target = await User.findOne({ _id: req.params.id, ...ofCompany(req) });
  if (!target) throw fail(404, 'User not found.');
  if (target._id.equals(req.user._id)) throw fail(403, 'Turn off your own under My account.');
  if (isProtected(req, target)) throw fail(403, 'Only the Super Admin can change this account.');
  if (!target.twoStepOn) throw fail(409, 'Two-step sign-in is already off.');
  await switchOff(target._id);
  await tellUsers(req.companyOwnerId, [target._id], { title: 'Two-step sign-in was turned off for your login', message: `${req.user.name} did this. If you did not ask for it, tell the Operations Manager.`, link: '/portal?tab=account' });
  return null;
}));

// Says yes or no to the role that came with a new designation. A new password comes back once, to hand over.
router.post('/:id/access', route(async (req) => {
  const target = await User.findOne({ _id: req.params.id, ...ofCompany(req) });
  if (!target || target.role === 'superadmin') throw fail(404, 'User not found.');
  if (target._id.equals(req.user._id)) throw fail(403, 'Somebody else has to answer this for you.');
  return answerRequest(target, { approve: req.body.approve === true, role: req.body.role });
}));

router.delete('/:id', async (req, res, next) => {
  try {
    const target = await User.findOne({ _id: req.params.id, ...ofCompany(req) });
    if (!target || target._id.equals(req.user._id)) return res.status(404).json({ success: false, message: 'User not found or cannot be deleted.' });
    if (isProtected(req, target) || target._id.equals(req.companyOwnerId)) return res.status(403).json({ success: false, message: 'The Super Admin account cannot be deleted.' });
    const team = await Employee.countDocuments({ manager: target._id });
    if (team) return res.status(409).json({ success: false, message: teamMessage(team) });
    // Projects and payments are looked up through their creator, so hand them to the
    // company owner first. Otherwise they disappear from every list and report.
    await Promise.all([
      Project.updateMany({ user: target._id }, { user: req.companyOwnerId }),
      Payment.updateMany({ user: target._id }, { user: req.companyOwnerId }),
      Project.updateMany({ projectManagers: target._id }, { $pull: { projectManagers: target._id } }),
      Kpi.deleteMany({ manager: target._id }),
      Picture.deleteOne({ user: target._id }),
    ]);
    await User.deleteOne({ _id: target._id });
    await forgetPeople([target._id]);
    res.json({ success: true, message: 'User deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
