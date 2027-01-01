// Company emails at Hostinger and the Slack invite, for people who join.
const express = require('express');
const Employee = require('../models/Employee');
const WelcomeSetting = require('../models/WelcomeSetting');
const { createLimiter } = require('../middleware/loginLimiter');
const { protect } = require('../middleware/auth');
const { isDateKey } = require('../utils/calendar');
const { accessFor, sendAccess } = require('../utils/hr/accessEmail');
const { domainOf, giveEmail, keyOf, sealKey, settingFor } = require('../utils/hr/companyEmail');
const { fail, finalSay, hrOnly, route } = require('../utils/hr/access');
const { openLogin } = require('../utils/hr/logins');
const { queueInvite, readSlackLink, sendWaiting } = require('../utils/hr/slackInvites');
const hostinger = require('../utils/mail/hostinger');
const { isSecure } = require('../utils/requestOrigin');
const { hasFullAccess } = require('../utils/roles');

const router = express.Router();
router.use(protect, hrOnly);

const shown = (req, setting) => ({ domain: setting?.hostingerKey ? setting.domain : '', companyDomain: domainOf(setting), slackLink: setting?.slackLink || '', slackLinkUntil: setting?.slackLinkUntil || '', canConnect: hasFullAccess(req.user) });
const save = (req, changes) => WelcomeSetting.findOneAndUpdate({ owner: req.companyOwnerId }, changes, { upsert: true, new: true }).select('+hostingerKey').lean();

router.get('/', route(async (req) => shown(req, await settingFor(req.companyOwnerId))));

// Asked separately, because Hostinger has to answer it.
router.get('/seats', route(async (req) => {
  const setting = await settingFor(req.companyOwnerId);
  const key = keyOf(setting);
  const [plans, used] = await Promise.all([hostinger.plans(key), hostinger.mailboxCount(key, setting.orderId)]);
  const plan = plans.find((p) => p.id === setting.orderId);
  if (!plan) throw fail(409, `Hostinger no longer shows an active email plan for ${setting.domain}.`);
  return { used, seats: plan.seats };
}));

const connecting = createLimiter((req) => String(req.user._id), 'Too many wrong keys. Please try again in a few minutes.');
router.put('/hostinger', finalSay, connecting.limiter, route(async (req) => {
  if (!isSecure(req)) throw fail(403, 'Open the ERP on its secure https address to do this.');
  const key = typeof req.body.key === 'string' ? req.body.key.trim() : '';
  if (!/^[\x21-\x7e]{10,500}$/.test(key)) throw fail(400, 'Paste the API key from Hostinger.');
  const plans = await hostinger.plans(key).catch((err) => {
    if (!err.badKey) throw err;
    connecting.recordFailure(req);
    throw fail(400, 'Hostinger does not accept this key. Copy it again from Hostinger.');
  });
  if (!plans.length) throw fail(409, 'This Hostinger account has no active email plan with a domain.');
  const wanted = String(req.body.domain || '').trim().toLowerCase();
  const plan = wanted ? plans.find((p) => p.domain === wanted) : plans.length === 1 && plans[0];
  // With more than one, the person chooses. Nothing is saved yet.
  if (!plan) return { choose: [...new Set(plans.map((p) => p.domain))].sort() };
  return shown(req, await save(req, { hostingerKey: sealKey(key), orderId: plan.id, domain: plan.domain }));
}));

router.delete('/hostinger', finalSay, route(async (req) => shown(req, await save(req, { $unset: { hostingerKey: 1 }, orderId: '', domain: '' }))));

router.put('/slack', route(async (req) => {
  const slackLink = readSlackLink(req.body.link);
  const slackLinkUntil = (slackLink && req.body.until) || '';
  if (slackLinkUntil && !isDateKey(slackLinkUntil)) throw fail(400, 'Choose the last day the link works.');
  const setting = await save(req, { slackLink, slackLinkUntil });
  // Whoever was waiting for a link that works gets it now.
  await Employee.updateMany({ owner: req.companyOwnerId, 'slackInvite.state': 'waiting' }, slackLink ? { 'slackInvite.next': new Date(), 'slackInvite.tries': 0 } : { slackInvite: null });
  setImmediate(() => sendWaiting({ owner: req.companyOwnerId }));
  return shown(req, setting);
}));

const findEmployee = async (req) => {
  const employee = await Employee.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!employee) throw fail(404, 'Employee not found.');
  return employee;
};

// For somebody who is on the list already. They get a login too when they have none.
router.post('/employees/:id', route(async (req) => {
  const { employee, result } = await giveEmail({ employee: await findEmployee(req), kind: req.body.kind, localPart: req.body.localPart, actor: req.user });
  const login = await openLogin({ employee, actor: req.user });
  return { companyEmail: result, login: login?.state === 'exists' ? null : login };
}, 201));

// The page that sends it is the address they get. Other websites cannot call this (utils/security/headers.js).
const portalOf = (req) => `${/^https?:\/\/[a-z0-9.:-]+$/i.test(req.headers.origin || '') ? req.headers.origin : 'https://erp.instechsol.com'}/login`;

router.get('/employees/:id/access', route(async (req) => accessFor(await findEmployee(req))));
router.post('/employees/:id/access', route(async (req) => sendAccess({ employee: await findEmployee(req), actor: req.user, to: req.body.to, password: req.body.password, portal: portalOf(req) })));

router.post('/employees/:id/slack', route(async (req) => {
  const employee = await findEmployee(req);
  if (employee.status !== 'active') throw fail(409, 'Only active employees are invited.');
  if (!employee.companyEmail) throw fail(409, 'Add their company email first.');
  const state = await queueInvite(employee);
  if (state === 'no_link') throw fail(409, 'Add the Slack invite link first, under Onboarding, Email and Slack.');
  if (state === 'no_sender') throw fail(409, 'The ERP has no mailbox to send this from. Add a shared one, such as hr@, under Email, Mailboxes.');
  return { slack: state };
}));

module.exports = router;
