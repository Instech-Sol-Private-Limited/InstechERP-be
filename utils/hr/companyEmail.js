// The company email of somebody who joins: made at Hostinger and opened for them in the ERP. HR can email them its
// password with their login (utils/hr/accessEmail.js), and they can choose their own under Email, Mailboxes.
const crypto = require('crypto');
const Employee = require('../../models/Employee');
const Mailbox = require('../../models/Mailbox');
const User = require('../../models/User');
const WelcomeSetting = require('../../models/WelcomeSetting');
const hostinger = require('../mail/hostinger');
const { decrypt, encrypt } = require('../mail/secrets');
const company = require('../company');
const { PORTAL_ROLES, hasFullAccess } = require('../roles');
const { fail, runsHr } = require('./access');
const { queueInvite } = require('./slackInvites');

const LOCAL_PART = /^(?=[a-z0-9])(?=.*[a-z0-9]$)[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/; // Hostinger's own rule
const SEALED = 'hostinger-api'; // what the key is tied to when it is encrypted

const sealKey = (key) => encrypt(key, SEALED);
const settingFor = (owner) => WelcomeSetting.findOne({ owner }).select('+hostingerKey').lean();
function keyOf(setting) {
  if (!setting?.hostingerKey || !setting.orderId) throw fail(409, 'Hostinger is not connected yet. The Super Admin or the Operations Manager does this under HR, Onboarding, Email and Slack.');
  try {
    return decrypt(setting.hostingerKey, SEALED);
  } catch (err) {
    console.error('Hostinger key:', err.message);
    throw fail(409, 'The saved Hostinger key can no longer be read. Add it again under HR, Onboarding, Email and Slack.');
  }
}

// Somebody may have to type it, so without letters that look alike. Drawn again until it meets Hostinger's rules.
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newPassword() {
  const part = () => Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
  const password = `${[part(), part(), part()].join('-')}!`;
  return [/[a-z]/, /[A-Z]/, /\d/].every((r) => r.test(password)) ? password : newPassword();
}

// The domain of every company email, also before Hostinger is connected.
const domainOf = (setting) => (setting?.hostingerKey && setting.domain) || company.email.split('@')[1];

function readLocalPart(employee, localPart, actor) {
  const name = String(localPart || '').trim().toLowerCase();
  if (!runsHr(actor)) throw fail(403, 'Only HR can set company emails.');
  if (employee.status !== 'active') throw fail(409, 'Only active employees get a company email.');
  if (name.length > 50 || !LOCAL_PART.test(name)) throw fail(400, 'The part before the @ can have small letters, numbers, dots, dashes and underscores, and starts and ends with a letter or number.');
  return name;
}
const takenBySomebody = async ({ owner, _id }, address) => (await Employee.exists({ owner, companyEmail: address, _id: { $ne: _id } })) || (await User.exists({ email: address, employee: { $ne: _id } }));

async function create({ employee, localPart, actor }) {
  const owner = employee.owner;
  const name = readLocalPart(employee, localPart, actor);
  if (employee.companyEmail) throw fail(409, `They already have ${employee.companyEmail}.`);
  const setting = await settingFor(owner);
  const key = keyOf(setting);
  const address = `${name}@${setting.domain}`;
  const taken = (await Mailbox.exists({ owner, address })) || (await takenBySomebody(employee, address));
  if (taken) throw fail(409, `${address} is already in use. Choose another one.`);
  const user = await User.findOne({ employee: employee._id }).select('_id').lean();
  const own = user && (await Mailbox.findOne({ owner, shared: false, people: user._id }).select('address').lean());
  if (own) throw fail(409, `They already opened ${own.address} in the ERP as their own mailbox.`);

  const password = newPassword();
  const made = await hostinger.createMailbox(key, setting.orderId, name, password).catch((err) => {
    if (err.hostinger === 409) throw fail(409, `${address} already exists at Hostinger. If it is theirs, choose the option for an email that exists. Otherwise use another one.`);
    if (err.uncertain) throw fail(502, `Hostinger did not answer, so it is not certain that ${address} was made. Look in Hostinger before you try again.`);
    throw err;
  });
  await Mailbox.create({ owner, address, name: employee.employeeName.slice(0, 80), provider: 'hostinger', shared: false, people: user ? [user._id] : [], employee: employee._id, hostingerId: String(made.id || ''), passwordSetAt: new Date(), secret: encrypt(password, address) });
  const saved = await Employee.findByIdAndUpdate(employee._id, { companyEmail: address, ...(!employee.email && { email: address }) }, { new: true });
  const slack = await queueInvite(saved);
  return { employee: saved, result: { state: 'created', address, slack } };
}

// An address that exists already. The ERP has no password for it, so they connect it themselves under Email.
async function useExisting({ employee, localPart, actor, invite }) {
  const owner = employee.owner;
  const name = readLocalPart(employee, localPart, actor);
  if (employee.companyEmail && !employee.companyEmailTyped) throw fail(409, `The ERP made ${employee.companyEmail} for them, so it stays.`);
  const setting = await settingFor(owner);
  const address = `${name}@${domainOf(setting)}`;
  const user = await User.findOne({ employee: employee._id }).select('email role').lean();
  const theirs = await Mailbox.findOne({ owner, address, shared: false }).select('people').lean();
  if ((await takenBySomebody(employee, address)) || (theirs && !theirs.people.some((p) => String(p) === String(user?._id)))) throw fail(409, `${address} already belongs to somebody else in the ERP.`);
  if (setting?.hostingerKey) {
    // A typing mistake is found here. When Hostinger does not answer, HR's word counts.
    const exists = await hostinger.mailboxExists(keyOf(setting), setting.orderId, address).catch(() => true);
    if (!exists) throw fail(404, `${address} does not exist at Hostinger. Check the spelling, or create it as a new email.`);
  }
  // A correction also moves the login that was made with the old address.
  const before = employee.companyEmail;
  const moves = before && before !== address && user?.email === before;
  if (moves && !PORTAL_ROLES.includes(user.role) && !hasFullAccess(actor)) throw fail(403, 'They sign in to a staff account with this email. Ask the Operations Manager or the Super Admin to change it.');
  if (moves) await User.updateOne({ _id: user._id }, { email: address });
  const saved = await Employee.findByIdAndUpdate(employee._id, { companyEmail: address, companyEmailTyped: true, ...((!employee.email || employee.email === before) && { email: address }), ...(before !== address && { slackInvite: null }) }, { new: true });
  return { employee: saved, result: { state: 'existing', address, slack: invite ? await queueInvite(saved) : undefined } };
}

// `kind` is "new" or "existing".
const giveEmail = ({ kind, ...what }) => (kind === 'existing' ? useExisting(what) : create(what));

// Never stops the hiring: what went wrong comes back in the answer, and HR can try again from the profile.
// `wanted` is { kind, localPart }, or nothing when they get no company email now.
async function tryEmail({ employee, wanted, actor }) {
  if (!wanted?.localPart) return { employee, result: null };
  try {
    return await giveEmail({ employee, kind: wanted.kind, localPart: wanted.localPart, actor, invite: true });
  } catch (err) {
    if (!err.status) console.error(err.stack);
    return { employee: (await Employee.findById(employee._id)) || employee, result: { state: 'failed', reason: err.status ? err.message : 'Something went wrong in the ERP.' } };
  }
}

// A new login opens the mailbox that was made for that person.
const openFor = (employee, user) => Mailbox.updateOne({ owner: employee.owner, employee: employee._id, shared: false, people: { $size: 0 } }, { people: [user._id] });

// Says whether it was changed: not for a mailbox that was made elsewhere, or once Hostinger is disconnected.
async function changePassword(box, password) {
  const setting = box.hostingerId && (await settingFor(box.owner));
  if (!setting?.hostingerKey) return false;
  const key = keyOf(setting);
  if (password.length < 8 || password.length > 50 || ![/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].every((r) => r.test(password))) throw fail(400, 'Use 8 to 50 characters, with a capital letter, a small letter, a number and a sign such as ! or #.');
  await hostinger.setPassword(key, box.hostingerId, password);
  return true;
}

module.exports = { changePassword, domainOf, giveEmail, keyOf, openFor, sealKey, settingFor, tryEmail };
