const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const { addDesignation, protect, sessionUser } = require('../middleware/auth');
const { loginLimiter, recordFailure, clearFailures } = require('../middleware/loginLimiter');

const generateToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

// Nobody can register. HR and the Super Admin create logins, and `npm run seed` on the server creates the first Super Admin.
// POST /api/auth/login
router.post(
  '/login',
  loginLimiter,
  [
    body('email').isEmail().withMessage('Valid email is required').normalizeEmail(),
    body('password').notEmpty().withMessage('Password is required'),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, errors: errors.array() });
      }

      const { email, password } = req.body;
      const user = await User.findOne({ email }).select('+password');

      if (!user || !(await user.comparePassword(password))) {
        recordFailure(req);
        return res.status(401).json({ success: false, message: 'Invalid email or password.' });
      }
      clearFailures(req);
      if (user.status === 'disabled') {
        return res.status(403).json({ success: false, message: 'Your account is disabled.' });
      }

      if (user.mustChangePassword && user.passwordExpiresAt && user.passwordExpiresAt < new Date()) {
        return res.status(403).json({ success: false, message: 'This one-time password has expired. Ask HR for a new one.' });
      }

      const token = generateToken(user._id);
      await addDesignation(user);

      res.json({ success: true, token, user: sessionUser(user) });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/auth/me  — protected
router.get('/me', protect, async (req, res) => {
  res.json({ success: true, user: sessionUser(req.user) });
});

// PATCH /api/auth/me  — update profile
router.patch(
  '/me',
  protect,
  [body('name').optional().trim().notEmpty()],
  async (req, res, next) => {
    try {
      const { name, currency } = req.body;
      const updates = {};
      if (name) updates.name = name;
      if (currency) updates.currency = currency;

      const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true, runValidators: true });
      await addDesignation(user);
      res.json({ success: true, user: sessionUser(user) });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/auth/change-password
router.patch('/change-password', protect, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      return res.status(400).json({ success: false, message: 'Current and new password are required.' });
    }
    const user = await User.findById(req.user._id).select('+password');

    if (!(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters.' });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({ success: false, message: 'Choose a password that is different from the current one.' });
    }

    user.set({ password: newPassword, mustChangePassword: false, passwordExpiresAt: null });
    await user.save();

    res.json({ success: true, message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
