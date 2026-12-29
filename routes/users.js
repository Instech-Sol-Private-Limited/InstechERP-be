const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const Project = require('../models/Project');
const Payment = require('../models/Payment');
const { protect, restrictTo } = require('../middleware/auth');

router.use(protect, restrictTo('superadmin'));

router.get('/', async (req, res, next) => {
  try {
    const users = await User.find({ $or: [{ _id: req.user._id }, { companyOwner: req.user._id }, { createdBy: req.user._id }] }).select('-password').sort('-createdAt');
    res.json({ success: true, data: users });
  } catch (err) { next(err); }
});

router.post('/', [
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('email').isEmail().withMessage('Valid email is required').normalizeEmail(),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('role').isIn(['admin','hr','project_manager','accountant']).withMessage('Only admin, HR, Project Manager, or Accountant accounts can be created here'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const existing = await User.findOne({ email: req.body.email });
    if (existing) return res.status(409).json({ success: false, message: 'Email already registered.' });
    const user = await User.create({ ...req.body, companyOwner: req.user._id, createdBy: req.user._id, permissions: req.body.permissions || undefined });
    res.status(201).json({ success: true, data: user });
  } catch (err) { next(err); }
});

router.patch('/:id', [
  body('role').optional().isIn(['admin','hr','project_manager','accountant']).withMessage('Only admin, HR, Project Manager, or Accountant roles can be assigned'),
  body('password').optional({ checkFalsy: true }).isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
    const target = await User.findOne({ _id: req.params.id, $or: [{ companyOwner: req.user._id }, { createdBy: req.user._id }] });
    if (!target) return res.status(404).json({ success: false, message: 'User not found or cannot be edited.' });
    if (target.role === 'employee' && req.body.role && req.body.role !== 'employee') return res.status(400).json({ success: false, message: 'Create a separate staff account instead of changing an employee login.' });
    const allowed = ['name','currency','role','permissions','status'];
    allowed.forEach((k) => { if (req.body[k] !== undefined) target[k] = req.body[k]; });
    if (target.isModified('role') && req.body.permissions === undefined) target.permissions = {}; // fall back to the new role's defaults
    if (req.body.password) target.password = req.body.password;
    await target.save();
    res.json({ success: true, data: target });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const target = await User.findOne({ _id: req.params.id, $or: [{ companyOwner: req.user._id }, { createdBy: req.user._id }] });
    if (!target || target._id.equals(req.user._id)) return res.status(404).json({ success: false, message: 'User not found or cannot be deleted.' });
    // Projects and payments are looked up through their creator, so hand them to the
    // company owner first. Otherwise they disappear from every list and report.
    await Promise.all([
      Project.updateMany({ user: target._id }, { user: req.user._id }),
      Payment.updateMany({ user: target._id }, { user: req.user._id }),
      Project.updateMany({ projectManagers: target._id }, { $pull: { projectManagers: target._id } }),
    ]);
    await User.deleteOne({ _id: target._id });
    res.json({ success: true, message: 'User deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
