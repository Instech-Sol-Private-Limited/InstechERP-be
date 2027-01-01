const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const { addDesignation, protect, sessionUser } = require('../middleware/auth');
const { loginLimiter, recordFailure, clearFailures } = require('../middleware/loginLimiter');
const { companyEmailMessage, isCompanyEmail } = require('../utils/security/companyEmail');
const { noteEvent } = require('../utils/records/activity');
const { halfToken, mustSetUp, sessionToken } = require('../utils/security/sessions');

const { MIN_PASSWORD } = User;
// Compared when nobody has this email, so the answer takes as long as for a wrong password.
const NOBODY = bcrypt.hashSync('nobody signs in with this', 12);

router.use('/two-step', require('./twoStep'));

// Nobody can register. HR and the Super Admin create logins, and `npm run seed` on the server creates the first Super Admin.
// POST /api/auth/login
router.post(
  '/login',
  loginLimiter,
  [
    body('email').isString().isEmail().withMessage('Valid email is required').normalizeEmail(),
    body('password').isString().notEmpty().withMessage('Password is required'),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, errors: errors.array() });
      }

      const { email, password } = req.body;
      const user = await User.findOne({ email }).select('+password');
      const right = user ? await user.comparePassword(password) : (await bcrypt.compare(password, NOBODY), false);
      const ofCompany = await isCompanyEmail(email);

      // The same answer for every private email, so it never says whether a login with it exists.
      if (!right || (!ofCompany && user.role !== 'superadmin')) {
        recordFailure(req);
        await noteEvent('sign_in_failed', { label: email });
        return res.status(401).json({ success: false, message: ofCompany ? 'Invalid email or password.' : companyEmailMessage() });
      }
      clearFailures(req);
      if (user.status === 'disabled') {
        return res.status(403).json({ success: false, message: 'Your account is disabled.' });
      }

      if (user.mustChangePassword && user.passwordExpiresAt && user.passwordExpiresAt < new Date()) {
        return res.status(403).json({ success: false, message: 'This one-time password has expired. Ask HR for a new one.' });
      }

      // The password alone does not open anything: the code comes next, at /two-step/verify.
      if (user.twoStepOn) return res.json({ success: true, needsCode: true, ticket: halfToken(user) });

      await addDesignation(user);
      await noteEvent('signed_in', { user });
      res.json({ success: true, token: sessionToken(user), user: { ...sessionUser(user), mustSetUpTwoStep: await mustSetUp(user) } });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/auth/me  — protected
router.get('/me', protect, async (req, res, next) => {
  try {
    res.json({ success: true, user: { ...sessionUser(req.user), mustSetUpTwoStep: await mustSetUp(req.user) } });
  } catch (err) {
    next(err);
  }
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
      if (name) updates.name = String(name);
      if (currency) updates.currency = String(currency);

      const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true, runValidators: true });
      await addDesignation(user);
      res.json({ success: true, user: sessionUser(user) });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/auth/change-password. Every other sign-in of this login ends, and this one goes on with the new token.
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

    if (newPassword.length < MIN_PASSWORD) {
      return res.status(400).json({ success: false, message: `New password must be at least ${MIN_PASSWORD} characters.` });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({ success: false, message: 'Choose a password that is different from the current one.' });
    }

    user.set({ password: newPassword, mustChangePassword: false, passwordExpiresAt: null });
    await user.save();

    res.json({ success: true, message: 'Password updated successfully.', token: sessionToken(user) });
  } catch (err) {
    next(err);
  }
});

// Ends every other sign-in, for example on a lost laptop.
router.post('/sign-out-others', protect, async (req, res, next) => {
  try {
    const user = await User.findByIdAndUpdate(req.user._id, { $inc: { session: 1 } }, { new: true });
    await noteEvent('signed_out_others', { user });
    res.json({ success: true, token: sessionToken(user) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
