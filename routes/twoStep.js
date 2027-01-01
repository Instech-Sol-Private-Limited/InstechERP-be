// Two-step sign-in: the code after the password, and setting it up under My account.
const express = require('express');
const SecuritySetting = require('../models/SecuritySetting');
const User = require('../models/User');
const { addDesignation, protect, sessionUser } = require('../middleware/auth');
const { createLimiter } = require('../middleware/loginLimiter');
const { fail, finalSay, route } = require('../utils/hr/access');
const { noteEvent } = require('../utils/records/activity');
const { isSession, readHalfToken, sessionToken } = require('../utils/security/sessions');
const { isRequired, newCodes, newSecret, open, ruleFor, seal, stepOf, switchOff, useCode } = require('../utils/security/twoStep');

const router = express.Router();

// Counted for each login, wherever the tries come from: whoever gets this far already knows the password.
const tries = createLimiter((req) => String(req.half?.id || req.user?._id), 'Too many wrong codes or passwords. Please try again in 15 minutes.');
const WRONG = 'This code is not right. Use the newest one from your app.';

// ── Signing in ──────────────────────────────────────────────────────────────
router.post('/verify', (req, res, next) => {
  req.half = readHalfToken(String(req.body.ticket || ''));
  next(req.half ? undefined : fail(401, 'This took too long. Sign in with your password again.'));
}, tries.limiter, async (req, res, next) => {
  try {
    const user = await User.findById(req.half.id);
    if (!user || user.status === 'disabled' || !user.twoStepOn || !isSession({ s: req.half.s }, user)) throw fail(401, 'Sign in with your password again.');
    if (!(await useCode(user, req.body.code))) {
      tries.recordFailure(req);
      await noteEvent('sign_in_failed', { user, label: user.email });
      throw fail(400, WRONG);
    }
    tries.clearFailures(req);
    await addDesignation(user);
    await noteEvent('signed_in', { user });
    res.json({ success: true, token: sessionToken(user), user: { ...sessionUser(user), mustSetUpTwoStep: false } });
  } catch (err) { next(err); }
});

// ── Your own ────────────────────────────────────────────────────────────────
router.use(protect);

router.get('/', route(async (req) => {
  const { twoStep } = await User.findById(req.user._id).select('+twoStep').lean();
  return { on: req.user.twoStepOn, since: twoStep?.since || null, codesLeft: twoStep?.codes?.length || 0, required: await isRequired(req.user), rule: await ruleFor(req.companyOwnerId) };
}));

// An open computer is not enough to change this: the password is asked for again.
const checkPassword = async (req) => {
  const user = await User.findById(req.user._id).select('+password +twoStep');
  if (typeof req.body.password !== 'string' || !(await user.comparePassword(req.body.password))) {
    tries.recordFailure(req);
    throw fail(400, 'This password is not right.');
  }
  return user;
};
const checkCode = async (req, user) => {
  if (!(await useCode(user, req.body.code))) {
    tries.recordFailure(req);
    throw fail(400, WRONG);
  }
  tries.clearFailures(req);
};

// Nothing changes until the first code from the app was right, so nobody locks themselves out with a half-finished setup.
router.post('/start', tries.limiter, route(async (req) => {
  const user = await checkPassword(req);
  if (user.twoStepOn) throw fail(409, 'Two-step sign-in is already on.');
  const secret = newSecret();
  await User.updateOne({ _id: user._id }, { $set: { twoStep: { waiting: seal(secret, user) } } });
  const name = encodeURIComponent(`Instech ERP:${user.email}`);
  return { secret, address: `otpauth://totp/${name}?secret=${secret}&issuer=${encodeURIComponent('Instech ERP')}&algorithm=SHA1&digits=6&period=30` };
}));

router.post('/confirm', tries.limiter, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('+twoStep');
    if (user.twoStepOn) throw fail(409, 'Two-step sign-in is already on.');
    const secret = user.twoStep?.waiting && open(user.twoStep.waiting, user);
    if (!secret) throw fail(409, 'Start again with a new QR code.');
    const code = String(req.body.code || '').replace(/\s/g, '');
    const step = /^\d{6}$/.test(code) ? stepOf(secret, code) : null;
    if (step === null) {
      tries.recordFailure(req);
      throw fail(400, WRONG);
    }
    tries.clearFailures(req);
    const codes = await newCodes(user);
    const saved = await User.findOneAndUpdate(
      { _id: user._id, twoStepOn: { $ne: true } },
      { $set: { twoStepOn: true, twoStep: { secret: user.twoStep.waiting, waiting: '', codes: codes.kept, lastStep: step, since: new Date() } }, $inc: { session: 1 } },
      { new: true },
    );
    if (!saved) throw fail(409, 'Two-step sign-in is already on.');
    res.json({ success: true, data: { codes: codes.shown }, token: sessionToken(saved) });
  } catch (err) { next(err); }
});

router.post('/codes', tries.limiter, route(async (req) => {
  const user = await checkPassword(req);
  if (!user.twoStepOn) throw fail(409, 'Turn on two-step sign-in first.');
  await checkCode(req, user);
  const codes = await newCodes(user);
  await User.updateOne({ _id: user._id, twoStepOn: true }, { $set: { 'twoStep.codes': codes.kept } });
  return { codes: codes.shown };
}));

router.post('/off', tries.limiter, async (req, res, next) => {
  try {
    const user = await checkPassword(req);
    if (!user.twoStepOn) throw fail(409, 'Two-step sign-in is already off.');
    await checkCode(req, user);
    if (await isRequired(user)) throw fail(403, 'The company asks for two-step sign-in, so it stays on.');
    await switchOff(user._id);
    res.json({ success: true, token: sessionToken(await User.findById(user._id)) });
  } catch (err) { next(err); }
});

// ── For the company ─────────────────────────────────────────────────────────
router.put('/rule', finalSay, route(async (req) => {
  const { twoStepFor } = req.body;
  if (!SecuritySetting.REQUIRE.includes(twoStepFor)) throw fail(400, 'Choose who has to use it.');
  // Whoever asks it of others knows that it works, and is not the first to be stopped by it.
  if (twoStepFor !== 'nobody' && !req.user.twoStepOn) throw fail(409, 'Turn it on for yourself first, under My account.');
  await SecuritySetting.updateOne({ owner: req.companyOwnerId }, { $set: { twoStepFor, updatedBy: req.user._id } }, { upsert: true });
  return null;
}));

module.exports = router;
