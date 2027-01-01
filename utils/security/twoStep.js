// Two-step sign-in with an authenticator app (RFC 6238: six digits, a new code every 30 seconds).
const crypto = require('crypto');
const { promisify } = require('util');
const SecuritySetting = require('../../models/SecuritySetting');
const User = require('../../models/User');
const { decrypt, encrypt } = require('../mail/secrets');
const { isPortalRole } = require('../roles');

const scrypt = promisify(crypto.scrypt);
const STEP = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // none that look alike
const CODES = 8;

// ── The codes of the app ────────────────────────────────────────────────────
const newSecret = () => Array.from(crypto.randomBytes(32), (b) => BASE32[b % 32]).join('');
function fromBase32(text) {
  const bits = [...text].map((c) => BASE32.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => Number.parseInt(b, 2)));
}
function codeAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  return String((mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const stepNow = () => Math.floor(Date.now() / 1000 / STEP);
// The step a code belongs to, or null. A phone that is half a minute off still works.
function stepOf(secret, code) {
  const now = stepNow();
  return [now, now - 1, now + 1].find((s) => crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) ?? null;
}

// ── What is kept ────────────────────────────────────────────────────────────
// Tied to the login, so one person's secret cannot be moved to another.
const sealedFor = (user) => `two-step:${user._id}`;
const seal = (secret, user) => encrypt(secret, sealedFor(user));
function open(sealed, user) {
  try {
    return decrypt(sealed, sealedFor(user));
  } catch (err) {
    console.error('Two-step sign-in:', err.message); // another key; the recovery codes still work
    return null;
  }
}
const cleanCode = (code) => String(typeof code === 'string' ? code : '').toLowerCase().replace(/[\s-]/g, '');
const hashCode = async (code, user) => (await scrypt(code, `two-step:${user._id}`, 32)).toString('base64');

// Codes for when the phone is gone. Each works once, and they are shown once.
async function newCodes(user) {
  const codes = Array.from({ length: CODES }, () => Array.from({ length: 10 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''));
  return { shown: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`), kept: await Promise.all(codes.map((c) => hashCode(c, user))) };
}

// Checks a code from the app, or a recovery code, and uses it up. Two sign-ins at the same moment cannot share one.
async function useCode(user, value) {
  const code = cleanCode(value);
  const { twoStep } = (await User.findById(user._id).select('+twoStep').lean()) || {};
  if (!twoStep) return false;
  if (/^\d{6}$/.test(code)) {
    const secret = twoStep.secret && open(twoStep.secret, user);
    const step = secret ? stepOf(secret, code) : null;
    if (step === null) return false;
    return (await User.updateOne({ _id: user._id, 'twoStep.lastStep': { $lt: step } }, { $set: { 'twoStep.lastStep': step } })).modifiedCount === 1;
  }
  if (code.length !== 10) return false;
  const hash = await hashCode(code, user);
  return (await User.updateOne({ _id: user._id, 'twoStep.codes': hash }, { $pull: { 'twoStep.codes': hash } })).modifiedCount === 1;
}

// ── Who needs it ────────────────────────────────────────────────────────────
const ruleFor = async (owner) => (await SecuritySetting.findOne({ owner }).select('twoStepFor').lean())?.twoStepFor || 'nobody';
const ownerOf = (user) => (user.role === 'superadmin' ? user._id : user.companyOwner || user.createdBy || user._id);
async function isRequired(user) {
  const rule = await ruleFor(ownerOf(user));
  return rule === 'everybody' || (rule === 'staff' && !isPortalRole(user.role));
}

// Off again, and every open sign-in of this person ends.
const switchOff = (id) => User.updateOne({ _id: id }, { $set: { twoStepOn: false, twoStep: null }, $inc: { session: 1 } });

module.exports = { codeAt, isRequired, newCodes, newSecret, open, ruleFor, seal, stepNow, stepOf, switchOff, useCode };
