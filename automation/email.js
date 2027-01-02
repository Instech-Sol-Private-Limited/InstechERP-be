// Emails from automations. The team gets the same words as behind the bell. Clients, candidates and new people get one
// of the company's email templates, from a shared mailbox, and a copy stays in its Sent folder.
const AutomationRun = require('../models/AutomationRun');
const Mailbox = require('../models/Mailbox');
const MailTemplate = require('../models/MailTemplate');
const { escapeHtml } = require('../utils/mail/html');
const { sendNotice } = require('../utils/mail/notice');
const { KINDS, fill } = require('../utils/mail/records');
const { sendMail } = require('../utils/mail/send');
const starters = require('../utils/mail/starters');

const bad = (message) => Object.assign(new Error(message), { status: 400 });

// Whose details a trigger has, as a key of utils/mail/records.js. Null = nobody outside can be reached.
const OF_PROJECT = ['pm.brief.agreed', 'pm.update.sent', 'pm.project.delivered', 'pm.project.accepted'];
function mailAbout(trigger) {
  if (trigger.group === 'Invoices') return 'invoice';
  if (trigger.group === 'Clients and leads' && KINDS.lead) return 'lead';
  if (trigger.group === 'Recruitment' && trigger.recordLabel === 'Candidate') return 'candidate';
  if (trigger.group === 'Projects' || OF_PROJECT.includes(trigger.key)) return 'project';
  return trigger.about === 'none' ? null : 'employee';
}

// The mailbox that fits best, and otherwise the first shared one.
const FIRST = { invoice: /^(accounts?|billing|finance|invoices?)@/, candidate: /^(hr|careers|jobs)@/, employee: /^hr@/, project: /^(info|hello|contact|support|projects?)@/ };
async function senderFor(owner, about) {
  const shared = await Mailbox.find({ owner, shared: true, needsPassword: false }).select('+secret').sort('createdAt').lean();
  return shared.find((b) => FIRST[about]?.test(b.address)) || shared[0] || null;
}
const NO_SENDER = 'The ERP has no shared mailbox to send from. Add one under Email, Mailboxes';

// ── Templates ───────────────────────────────────────────────────────────────
// A template with open places such as [what was finished] needs a person, and so does one that speaks of an attachment.
const needsPerson = (t) => /\[[^\][]+\]|\battach/i.test(`${t.subject} ${t.html}`);
const usable = (t) => !!KINDS[t.about] && !needsPerson(t);
const starterKey = (t) => `starter:${t.name}`;
const companyTemplates = (owner) => MailTemplate.find({ owner, audience: { $ne: 'me' } }).sort('name').lean();

// What the company made of an example: saved from it (`standard`), or under the same name. Otherwise the example itself.
const versionOf = (starter, own) => own.find((t) => starter.key && t.standard === starter.key) || own.find((t) => t.name === starter.name && t.about === starter.about) || starter;

async function templateOptions({ owner }) {
  const own = await companyTemplates(owner);
  const versions = starters.map((s) => [s, versionOf(s, own)]);
  const rest = own.filter((t) => usable(t) && !versions.some(([, v]) => v === t));
  return [...versions.filter(([, v]) => usable(v)).map(([s, v]) => ({ value: starterKey(s), label: v.name, about: s.about })), ...rest.map((t) => ({ value: String(t._id), label: t.name, about: t.about }))];
}
async function templateFor(owner, value) {
  if (!String(value).startsWith('starter:')) return MailTemplate.findOne({ _id: value, owner, audience: { $ne: 'me' } }).lean();
  const starter = starters.find((t) => starterKey(t) === value);
  return starter && versionOf(starter, await companyTemplates(owner));
}

// ── Sending ─────────────────────────────────────────────────────────────────
// Says whether this step may send. Only once, also when the server stops halfway and the run is picked up again.
const claimStep = async ({ run, step }) => (await AutomationRun.updateOne({ _id: run._id, mailed: { $ne: step } }, { $addToSet: { mailed: step } })).modifiedCount === 1;

const MAX = 100;
// `messages`: [{ user, title, message }]. What goes wrong is said in the history; the message behind the bell goes out anyway.
async function emailTeam(ctx, messages) {
  const box = await senderFor(ctx.owner, 'employee');
  if (!box) return `. Not by email: ${NO_SENDER.charAt(0).toLowerCase()}${NO_SENDER.slice(1)}`;
  if (!(await claimStep(ctx))) return '. Not by email again, because the server stopped while it was sending';
  let sent = 0;
  let problem = '';
  for (const { user, title, message } of messages.filter((m) => m.user.email).slice(0, MAX)) {
    try {
      const text = escapeHtml(message).replace(/\r?\n/g, '<br>');
      const write = () => ({ subject: title, html: `<p><strong>${escapeHtml(title)}</strong></p>${text && `<p>${text}</p>`}<p>You can find it in the ERP, behind the bell.</p>` });
      await sendNotice({ owner: ctx.owner, box, to: { name: user.name, address: user.email }, write });
      sent += 1;
    } catch (err) {
      problem = err.message;
      if (err.code === 'MAILBOX_PASSWORD') break; // the others would fail as well
    }
  }
  return `. Emailed: ${sent}${problem && `. ${messages.length - sent} not emailed: ${problem}`}`;
}

const contactStep = {
  key: 'email_contact',
  label: 'Email the client, candidate or new person',
  hint: 'Goes out of the company, with one of your email templates',
  contact: true,
  fields: [{ key: 'template', label: 'Email template', type: 'choice', required: true, options: templateOptions, hint: 'Templates are written under Email. Those with open [places], and those that speak of an attachment, are left out' }],
  async check({ trigger, config, owner }) {
    const about = mailAbout(trigger);
    if (!about) throw bad('nobody outside the company can be emailed when the automation starts this way.');
    const template = await templateFor(owner, config.template);
    if (template?.about !== about) throw bad(`choose a template about ${KINDS[about].label.toLowerCase()}.`);
  },
  async run(ctx, config) {
    const about = mailAbout(ctx.trigger);
    const template = await templateFor(ctx.owner, config.template);
    if (!template || template.about !== about || !usable(template)) throw new Error('The email template is gone, or needs a person now. Choose another one in the automation');
    // Days can lie between the start and this step: paid by now, or taken back.
    if (ctx.trigger.still && !(await ctx.trigger.still(ctx))) return { status: 'skipped', message: 'Not sent, because it is no longer needed' };
    const box = await senderFor(ctx.owner, about);
    if (!box) throw new Error(NO_SENDER);
    // The automation writes for the company, and not for one person.
    const req = { companyOwnerId: ctx.owner, user: { _id: ctx.event.actor || ctx.owner, role: 'superadmin', name: 'The team' } };
    const { to, subject, html, missing } = await fill(req, template, about === 'employee' ? ctx.event.employee : ctx.event.record.id);
    if (!to.length) return { status: 'skipped', message: 'Not sent: there is no email address' };
    const gaps = missing.filter((m) => m !== 'Your designation');
    if (gaps.length) throw new Error(`Not sent to ${to[0].address}, because this is not filled in: ${gaps.join(', ')}`);
    if (!(await claimStep(ctx))) throw new Error(`The server stopped while this was being sent to ${to[0].address}. Look in the Sent folder of ${box.address} before you try it again`);
    await sendMail({ ...req, box, body: { to, subject, html: html.replace(/\{\{\s*me\.designation\s*\}\}(<br>)?/g, ''), branded: true } });
    return { status: 'done', message: `“${subject}” emailed to ${to[0].address} from ${box.address}` };
  },
};

module.exports = { contactStep, emailTeam, mailAbout, senderFor };
