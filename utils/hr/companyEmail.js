// The company email of somebody who joins: made at Hostinger and opened for them in the ERP, so nobody has to
// pass a mailbox password around. They choose their own under Email, Mailboxes when they want it on their phone.
const crypto = require('crypto');
const Employee = require('../../models/Employee');
const Mailbox = require('../../models/Mailbox');
const User = require('../../models/User');
const WelcomeSetting = require('../../models/WelcomeSetting');
const hostinger = require('../mail/hostinger');
const { decrypt, encrypt } = require('../mail/secrets');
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

// Meets Hostinger's rules whatever the draw: a capital, a small letter, a number and a sign.
const newPassword = () => `${crypto.randomBytes(18).toString('base64url')}aA7!`;

async function create({ employee, localPart, actor }) {
  const owner = employee.owner;
  const name = String(localPart || '').trim().toLowerCase();
  if (!runsHr(actor)) throw fail(403, 'Only HR can create company emails.');
  if (employee.status !== 'active') throw fail(409, 'Only active employees get a company email.');
  if (employee.companyEmail) throw fail(409, `They already have ${employee.companyEmail}.`);
  if (name.length > 50 || !LOCAL_PART.test(name)) throw fail(400, 'The part before the @ can have small letters, numbers, dots, dashes and underscores, and starts and ends with a letter or number.');
  const setting = await settingFor(owner);
  const key = keyOf(setting);
  const address = `${name}@${setting.domain}`;
  const taken = (await Mailbox.exists({ owner, address })) || (await Employee.exists({ owner, companyEmail: address })) || (await User.exists({ email: address, employee: { $ne: employee._id } }));
  if (taken) throw fail(409, `${address} is already in use. Choose another one.`);
  const user = await User.findOne({ employee: employee._id }).select('_id').lean();
  const own = user && (await Mailbox.findOne({ owner, shared: false, people: user._id }).select('address').lean());
  if (own) throw fail(409, `They already opened ${own.address} in the ERP as their own mailbox.`);

  const password = newPassword();
  const made = await hostinger.createMailbox(key, setting.orderId, name, password).catch((err) => {
    if (err.hostinger === 409) throw fail(409, `${address} already exists at Hostinger. Choose another one.`);
    if (err.uncertain) throw fail(502, `Hostinger did not answer, so it is not certain that ${address} was made. Look in Hostinger before you try again.`);
    throw err;
  });
  await Mailbox.create({ owner, address, name: employee.employeeName.slice(0, 80), provider: 'hostinger', shared: false, people: user ? [user._id] : [], employee: employee._id, hostingerId: String(made.id || ''), passwordSetAt: new Date(), secret: encrypt(password, address) });
  const saved = await Employee.findByIdAndUpdate(employee._id, { companyEmail: address, ...(!employee.email && { email: address }) }, { new: true });
  const slack = await queueInvite(saved);
  return { employee: saved, result: { state: 'created', address, slack } };
}

// Never stops the hiring: what went wrong comes back in the answer, and HR can try again from the profile.
async function tryCreate({ employee, localPart, actor }) {
  if (!localPart) return { employee, result: null };
  try {
    return await create({ employee, localPart, actor });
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

module.exports = { changePassword, create, keyOf, openFor, sealKey, settingFor, tryCreate };
