// The invite to Slack. Slack lets other programs invite people only on its Enterprise plan, so the ERP emails the
// invite link of the workspace. A new mailbox may need a few minutes before it works, so this tries again by itself.
const Employee = require('../../models/Employee');
const Mailbox = require('../../models/Mailbox');
const WelcomeSetting = require('../../models/WelcomeSetting');
const { todayKey } = require('../calendar');
const { deliver, load } = require('../mail/client');
const { escapeHtml, layout, toText } = require('../mail/html');
const { companyFor, firstName } = require('../mail/records');
const { tellDesk } = require('../notify');
const { fail } = require('./access');

const WAITS = [1, 2, 5, 10, 30, 60, 180]; // minutes before the next try
const LINK_PAGE = '/hr?tab=onboarding&view=welcome';

const works = (setting) => !!setting?.slackLink && (!setting.slackLinkUntil || setting.slackLinkUntil >= todayKey());

function readSlackLink(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch { /* said below */ }
  if (!url || url.protocol !== 'https:' || url.username || url.port || !/(^|\.)slack\.com$/.test(url.hostname) || text.length > 500) throw fail(400, 'Paste the invite link from Slack. It starts with https:// and is on slack.com.');
  return url.href;
}

// Their own mailbox when the ERP made it, and otherwise a shared one of the company, hr@ before others.
async function senderFor(employee) {
  const own = await Mailbox.findOne({ owner: employee.owner, employee: employee._id, shared: false }).select('+secret').lean();
  if (own) return own;
  const shared = await Mailbox.find({ owner: employee.owner, shared: true, needsPassword: false }).select('+secret').sort('createdAt').lean();
  return shared.find((b) => b.address.startsWith('hr@')) || shared[0] || null;
}

// Without any link the company does not use this, so nothing waits. With one that ran out, it waits for the new one.
async function queueInvite(employee) {
  const setting = await WelcomeSetting.findOne({ owner: employee.owner }).lean();
  if (!setting?.slackLink) return 'no_link';
  if (!(await senderFor(employee))) return 'no_sender';
  await Employee.updateOne({ _id: employee._id }, { slackInvite: { state: 'waiting', tries: 0, next: new Date() } });
  setImmediate(() => sendWaiting({ _id: employee._id }));
  return works(setting) ? 'sending' : 'old_link';
}

async function sendInvite(employee, link) {
  const box = await senderFor(employee);
  if (!box) throw fail(409, 'There is no mailbox in the ERP to send from.');
  const company = await companyFor(employee.owner);
  const html = `<p>Hi ${escapeHtml(firstName(employee.employeeName))},</p><p>Welcome to ${escapeHtml(company.name)}. The team talks on Slack. Open the link below and sign up with this email address, ${escapeHtml(employee.companyEmail)}.</p><p><a href="${escapeHtml(link)}">Join us on Slack</a></p><p>If the link does not open, copy this address into your browser:<br>${escapeHtml(link)}</p>`;
  const MailComposer = load('nodemailer/lib/mail-composer');
  const mail = new MailComposer({
    from: { name: company.name, address: box.address }, to: { name: employee.employeeName, address: employee.companyEmail },
    subject: 'Your invite to our Slack', text: toText(html), html: layout(html, true, company), disableFileAccess: true, disableUrlAccess: true,
  }).compile();
  await deliver(box, { from: box.address, to: [employee.companyEmail] }, await mail.build());
}

async function attempt(found) {
  const setting = await WelcomeSetting.findOne({ owner: found.owner }).lean();
  if (!works(setting)) return;
  const { next, tries = 0 } = found.slackInvite;
  // The next try is planned first, so a restart in between does not lose the invite.
  const claimed = await Employee.findOneAndUpdate(
    { _id: found._id, 'slackInvite.state': 'waiting', 'slackInvite.next': next },
    { 'slackInvite.tries': tries + 1, 'slackInvite.next': new Date(Date.now() + WAITS[Math.min(tries, WAITS.length - 1)] * 60000) },
    { new: true },
  ).lean();
  if (!claimed) return;
  const mine = { _id: found._id, 'slackInvite.state': 'waiting' };
  try {
    await sendInvite(claimed, setting.slackLink);
    await Employee.updateOne(mine, { slackInvite: { state: 'sent', at: new Date() } });
  } catch (err) {
    console.error('Slack invite:', err.message);
    if (tries + 1 < WAITS.length) return;
    await Employee.updateOne(mine, { slackInvite: { state: 'failed', at: new Date() } });
    await tellDesk(found.owner, 'hr', { title: `The Slack invite for ${found.employeeName} could not be emailed`, message: 'Open their profile under Employees to send it again.', link: `/hr?tab=employees&q=${encodeURIComponent(found.employeeName)}` });
  }
}

// Being sent right now. The ERP runs as one process, so this is enough to never send one twice.
const busy = new Set();
async function sendOne(found) {
  const id = String(found._id);
  if (busy.has(id)) return;
  busy.add(id);
  try {
    await attempt(found);
  } finally {
    busy.delete(id);
  }
}

async function sendWaiting(only = {}) {
  try {
    const waiting = await Employee.find({ ...only, status: 'active', 'slackInvite.state': 'waiting', 'slackInvite.next': { $lte: new Date() } }).sort('slackInvite.next').limit(50).lean();
    for (const e of waiting) await sendOne(e); // eslint-disable-line no-await-in-loop
  } catch (err) {
    console.error('Slack invites:', err);
  }
}

function start() {
  setInterval(sendWaiting, 60 * 1000).unref();
}

module.exports = { LINK_PAGE, queueInvite, readSlackLink, sendWaiting, start, works };
