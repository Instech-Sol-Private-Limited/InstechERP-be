// Sends an email that somebody wrote, and keeps a copy in the mailbox's Sent folder.
const MailLog = require('../../models/MailLog');
const { fail, pick } = require('../hr/access');
const { deliver, inFolder, load } = require('./client');
const { layout, toText } = require('./html');
const { folderOf, setAnswered } = require('./messages');
const { companyFor, unfilled } = require('./records');

const MAX_PEOPLE = 100; // Hostinger's limit for one email
const MAX_FILES = 20 * 1024 * 1024;
const ADDRESS = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/;
const oneLine = (value, max) => String(value || '').replace(/[\r\n\t\0]+/g, ' ').trim().slice(0, max);

function readPeople(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw fail(400, 'Check the email addresses.');
  return list.map((p) => {
    const address = oneLine(p?.address, 254);
    if (!ADDRESS.test(address)) throw fail(400, `"${address}" is not a complete email address.`);
    return { name: oneLine(p.name, 100), address };
  });
}

function readFiles(list = []) {
  if (!Array.isArray(list) || list.length > 20) throw fail(400, 'Attach at most 20 files.');
  const files = list.map((f) => ({ filename: oneLine(f?.name, 200).replace(/[/\\]/g, '-') || 'file', content: Buffer.from(String(f?.data || ''), 'base64') }));
  if (files.reduce((s, f) => s + f.content.length, 0) > MAX_FILES) throw fail(413, 'The attachments are larger than 20 MB together. Share a link instead.');
  return files;
}

const MESSAGE_ID = /^<[^<>\s]{1,500}>$/;

async function sendMail(req) {
  const { box, user, body } = req;
  const [to, cc, bcc] = [body.to, body.cc, body.bcc].map(readPeople);
  const everyone = [...to, ...cc, ...bcc];
  if (!everyone.length) throw fail(400, 'Say who this email is for.');
  if (everyone.length > MAX_PEOPLE) throw fail(400, `An email can go to at most ${MAX_PEOPLE} people.`);
  const subject = oneLine(body.subject, 300);
  const html = String(body.html || '');
  if (html.length > 3 * 1024 * 1024) throw fail(413, 'This email is too long.');
  if (!toText(html)) throw fail(400, 'Write something first.');
  const left = unfilled(subject, html);
  if (left.length) throw fail(400, `Fill in or remove {{${left[0]}}} first.`);

  const inReplyTo = MESSAGE_ID.test(body.inReplyTo) ? body.inReplyTo : undefined;
  const references = [].concat(body.references || []).filter((r) => MESSAGE_ID.test(r)).slice(-20);
  const branded = body.branded === true;
  const MailComposer = load('nodemailer/lib/mail-composer');
  const mail = new MailComposer({
    from: { name: box.shared ? box.name : user.name, address: box.address },
    to, cc, bcc, subject, inReplyTo,
    references: inReplyTo ? [...new Set([...references, inReplyTo])] : undefined,
    text: toText(html),
    html: layout(html, branded, await companyFor(req.companyOwnerId)),
    attachments: readFiles(body.files),
    // Only what is in the email itself is sent: no files from this server and nothing fetched from an address.
    disableFileAccess: true,
    disableUrlAccess: true,
  }).compile();
  const messageId = mail.messageId();
  const raw = await mail.build();
  const { rejected = [] } = await deliver(box, { from: box.address, to: everyone.map((p) => p.address) }, raw);

  // It has been sent. What goes wrong from here on is told, but must not look as if the email did not go out.
  let saved = false;
  try {
    const sent = await folderOf(box, 'sent');
    if (sent) saved = await inFolder(box, sent, Object.assign((client) => client.append(sent, raw, ['\\Seen']).then(Boolean), { once: true }));
    const answered = pick(body, ['folder', 'uid']);
    if (answered.folder && /^\d{1,10}$/.test(answered.uid)) await setAnswered(box, String(answered.folder), String(answered.uid));
  } catch (err) {
    console.error('Email, after sending:', err.message);
  }
  await MailLog.create({ owner: req.companyOwnerId, mailbox: box._id, by: user._id, messageId, to: everyone.map((p) => p.address), subject }).catch((err) => console.error('Email, log:', err.message));
  return { saved, rejected };
}

module.exports = { sendMail };
