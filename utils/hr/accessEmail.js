// Emails somebody who joins how to sign in, at their personal address: the ERP login, and the password of the
// company mailbox when the ERP made it. It is for people who have not signed in yet.
const validator = require('validator');
const Mailbox = require('../../models/Mailbox');
const User = require('../../models/User');
const { escapeHtml } = require('../mail/html');
const { sendNotice } = require('../mail/notice');
const { day } = require('../mail/records');
const { decrypt } = require('../mail/secrets');
const { isPortalRole, hasFullAccess } = require('../roles');
const { isCompanyEmail } = require('../security/companyEmail');
const { fail } = require('./access');
const { giveOneTimePassword } = require('./logins');
const { sharedSender } = require('./slackInvites');

const WEBMAIL = 'https://mail.hostinger.com';

// The mailbox the ERP made for them, until they choose a password of their own. That one stays private.
const madeFor = (employee) => Mailbox.findOne({ owner: employee.owner, employee: employee._id, shared: false }).select('+secret').lean();
const passwordKnown = (box) => !!box && !box.ownPassword && !box.needsPassword;

// Somebody can read a company address already when it existed before they were added.
const readable = async (employee, address) => !(await isCompanyEmail(address)) || (employee.companyEmailTyped && address === employee.companyEmail);

async function accessFor(employee) {
  const box = await madeFor(employee);
  return { to: employee.email && (await readable(employee, employee.email)) ? employee.email : '', mailbox: passwordKnown(box) ? box.address : '' };
}

async function loginOf(employee, actor) {
  if (employee.status !== 'active') throw fail(409, 'Only active employees can sign in.');
  const user = await User.findOne({ employee: employee._id }).select('+password');
  if (!user) throw fail(409, 'They have no login yet. Add their company email first.');
  if (user.role === 'superadmin' || (!isPortalRole(user.role) && !hasFullAccess(actor))) throw fail(403, 'This is a staff account. The Operations Manager or the Super Admin sends its details.');
  if (user.accessRequest?.fresh) throw fail(409, 'This login is waiting for the Operations Manager or the Super Admin.');
  if (user.status !== 'active') throw fail(409, 'This login is turned off.');
  if (!user.mustChangePassword) throw fail(409, 'They have already signed in and chosen a password. If they forgot it, make a new one under Sign-in access.');
  return user;
}

// A shared mailbox of the company, or that of whoever sends it, or else the new one itself.
const senderFor = async (employee, actor, made) => (await sharedSender(employee.owner)) || (await Mailbox.findOne({ owner: employee.owner, shared: false, needsPassword: false, people: actor._id }).select('+secret').lean()) || made;

const row = (label, value) => `<li><strong>${label}:</strong> ${value}</li>`;
const link = (url) => `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;

function letter({ employee, user, password, portal, mailbox }) {
  return (company) => {
    const name = company.name.replace(/\s*\(.*$/, '') || company.name;
    return {
      subject: `Company ERP Access – ${name}`,
      html: [
        `<p>Dear ${escapeHtml(employee.employeeName)},</p>`,
        `<p>Your account for the ${escapeHtml(name)} ERP system has been successfully created. Please find your login credentials below.</p>`,
        `<ul>${row('ERP Portal', link(portal))}${row('Email', escapeHtml(user.email))}${row('Temporary Password', escapeHtml(password))}</ul>`,
        `<p>The temporary password works until ${day(user.passwordExpiresAt)}.</p>`,
        mailbox && `<p>Your company email has been created too. It is already open for you in the ERP, under Email. To use it in the webmail or on your phone, sign in with these details.</p><ul>${row('Webmail', link(WEBMAIL))}${row('Company Email', escapeHtml(mailbox.address))}${row('Email Password', escapeHtml(mailbox.password))}</ul>`,
        '<p>Please log in, change your password, and verify your personal information. Moving forward, you are required to use the ERP system for attendance, leave requests, and other relevant HR-related activities.</p>',
        '<p>Please keep your login credentials confidential and do not share them with anyone.</p>',
        '<p>Kindly confirm once you have successfully logged in. If you experience any difficulties, please contact the HR department.</p>',
        `<p>Regards,<br>HR Department<br>${escapeHtml(company.name)}</p>`,
      ].filter(Boolean).join(''),
    };
  };
}

// `password` is the one-time password HR has on the screen. It is kept when it still works; otherwise a new one is made.
async function sendAccess({ employee, actor, to, password, portal }) {
  const address = String(to || '').trim().toLowerCase();
  if (!validator.isEmail(address)) throw fail(400, 'Enter their personal email address.');
  if (!(await readable(employee, address))) throw fail(400, 'Use their personal email. They cannot read the company one before they have these details.');
  const user = await loginOf(employee, actor);
  const made = await madeFor(employee);
  const box = await senderFor(employee, actor, made);
  if (!box) throw fail(409, 'The ERP has no mailbox to send this from. Add a shared one, such as hr@, under Email, Mailboxes.');
  const kept = typeof password === 'string' && password && user.passwordExpiresAt > new Date() && (await user.comparePassword(password));
  const oneTime = kept ? password : giveOneTimePassword(user, employee);
  const mailbox = passwordKnown(made) ? { address: made.address, password: decrypt(made.secret, made.address) } : null;
  await sendNotice({ owner: employee.owner, box, to: { name: employee.employeeName, address }, replyTo: box === made ? actor.email : undefined, write: letter({ employee, user, password: oneTime, portal, mailbox }) });
  // Saved after it was sent, so a password that HR gave out earlier keeps working when the email fails.
  if (!kept) await user.save();
  employee.accessSent = { at: new Date(), to: address };
  if (address !== employee.companyEmail) employee.email = address;
  await employee.save();
  return { to: address, at: employee.accessSent.at, mailbox: mailbox?.address || '' };
}

module.exports = { accessFor, sendAccess };
