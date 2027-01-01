// The company's email inside the ERP. Everyone opens the mailboxes they were given, and nobody else's.
const express = require('express');
const readJson = require('../../utils/security/json');
const Mailbox = require('../../models/Mailbox');
const MailLog = require('../../models/MailLog');
const User = require('../../models/User');
const { createLimiter } = require('../../middleware/loginLimiter');
const { protect } = require('../../middleware/auth');
const { fail, finalSay, pick, route, same } = require('../../utils/hr/access');
const { companyMembers } = require('../../utils/projects/access');
const { hasFullAccess } = require('../../utils/roles');
const { isSecure } = require('../../utils/requestOrigin');
const { checkLogin, drop } = require('../../utils/mail/client');
const { foldersOf, listMessages, move, readFile, readMessage, setFlags, unreadIn } = require('../../utils/mail/messages');
const { sendMail } = require('../../utils/mail/send');
const { changePassword } = require('../../utils/hr/companyEmail');
const { encrypt } = require('../../utils/mail/secrets');
const providers = require('../../utils/mail/providers');

const router = express.Router();
router.use(protect);
// Attachments travel inside the JSON, so only sending accepts a large body, and only from somebody who is signed in.
router.use('/boxes/:id/send', readJson({ limit: '30mb' }));
router.use(readJson());
router.use('/templates', require('./templates'));

const mine = (req) => ({ owner: req.companyOwnerId, people: req.user._id });
const forList = ({ _id, address, name, shared, signature, needsPassword, provider, hostingerId }) => ({ _id, address, name, shared, signature, needsPassword, provider, madeHere: !!hostingerId });

router.get('/', route(async (req) => {
  const secure = isSecure(req);
  return {
    secure,
    canManage: hasFullAccess(req.user),
    providers: Object.entries(providers).map(([key, { label }]) => ({ key, label })),
    boxes: secure ? (await Mailbox.find(mine(req)).sort('shared address').lean()).map(forList) : [],
  };
}));

// Unread emails for the menu, asked for on every page, so the mail server is asked at most once a minute.
// When it is slow, the last known number is the answer and the new one is there the next time.
const COUNT_MS = 60 * 1000;
const PATIENCE_MS = 2000;
const counts = new Map();
async function unreadOf(box) {
  const id = String(box._id);
  const known = counts.get(id) || { unread: 0, at: 0 };
  if (Date.now() - known.at < COUNT_MS) return known.unread;
  counts.set(id, { ...known, at: Date.now() });
  const fresh = unreadIn(box).then((unread) => { counts.set(id, { unread, at: Date.now() }); return unread; }, () => known.unread);
  return Promise.race([fresh, new Promise((resolve) => { setTimeout(resolve, PATIENCE_MS, known.unread).unref(); })]);
}
router.get('/count', route(async (req) => {
  if (!isSecure(req)) return { unread: 0 };
  const boxes = await Mailbox.find({ ...mine(req), needsPassword: false }).select('+secret').lean();
  return { unread: (await Promise.all(boxes.map(unreadOf))).reduce((s, n) => s + n, 0) };
}));
const recount = (box) => counts.set(String(box._id), { unread: counts.get(String(box._id))?.unread || 0, at: 0 });

// Passwords and emails would cross the internet readable for others without https.
router.use((req, res, next) => (isSecure(req) ? next() : next(fail(403, 'Email only works when the ERP is opened on its secure https address.'))));

// ─── Connecting mailboxes ────────────────────────────────────────────────────
const connecting = createLimiter((req) => String(req.user._id), 'Too many wrong passwords. Please try again in a few minutes.');

const readPassword = (req) => {
  const { password } = req.body;
  if (typeof password !== 'string' || !password || password.length > 200) throw fail(400, 'Enter the password of the mailbox.');
  return password;
};
async function tryLogin(req, box, password) {
  try {
    await checkLogin(box, password);
  } catch (err) {
    if (err.loginFailed) connecting.recordFailure(req);
    throw err;
  }
}
// People of this company, by the ids that were sent.
const readPeople = async (req) => {
  const ids = [].concat(req.body.people || []).map(String);
  const found = (await companyMembers(req.companyOwnerId)).map(String).filter((id) => ids.includes(id));
  if (!found.length) throw fail(400, 'Choose at least one person who can open this mailbox.');
  return found;
};

router.post('/boxes', connecting.limiter, route(async (req) => {
  const shared = req.body.shared === true;
  if (shared && !hasFullAccess(req.user)) throw fail(403, 'Shared mailboxes are added by the Operations Manager or the Super Admin.');
  if (!shared && (await Mailbox.exists({ ...mine(req), shared: false }))) throw fail(409, 'You have already connected your own mailbox. Disconnect it first.');
  const password = readPassword(req);
  const box = new Mailbox({ ...pick(req.body, ['address', 'name', 'signature']), owner: req.companyOwnerId, provider: req.body.provider || 'hostinger', shared, people: shared ? await readPeople(req) : [req.user._id], secret: 'x' });
  if (!Object.hasOwn(providers, box.provider)) throw fail(400, 'Choose the mail service.');
  await box.validate();
  if (await Mailbox.exists({ owner: box.owner, address: box.address })) throw fail(409, `${box.address} is already connected.`);
  await tryLogin(req, box, password);
  box.secret = encrypt(password, box.address);
  await box.save();
  return forList(box);
}, 201));

// Their own mailbox, or a shared one for the people who run the ERP.
async function changeable(req, res, next) {
  try {
    const box = await Mailbox.findOne({ _id: req.params.id, owner: req.companyOwnerId }).select('+secret');
    const own = box && !box.shared && box.people.some((p) => same(p, req.user));
    if (!box || !(own || hasFullAccess(req.user))) throw fail(404, 'Mailbox not found.');
    req.box = box;
    req.ownBox = own;
    next();
  } catch (err) { next(err); }
}

router.patch('/boxes/:id', changeable, connecting.limiter, route(async (req) => {
  const { box } = req;
  if (!box.shared && !req.ownBox) throw fail(403, 'Only its owner can change a personal mailbox.');
  box.set(pick(req.body, ['name', 'signature']));
  if (box.shared && req.body.people !== undefined) box.people = await readPeople(req);
  await box.validate();
  if (req.body.password) {
    const password = readPassword(req);
    // For a mailbox the ERP made, this is where its owner chooses the password. Others were changed elsewhere first.
    if (await changePassword(box, password)) box.passwordSetAt = new Date();
    else await tryLogin(req, box, password);
    box.set({ secret: encrypt(password, box.address), needsPassword: false, ownPassword: true });
    box.markModified('needsPassword'); // the old password may have been refused in the meantime
  }
  await box.save();
  return forList(box);
}));

// Only the connection goes away. The emails stay with the mail service.
router.delete('/boxes/:id', changeable, route(async (req) => {
  await req.box.deleteOne();
  await MailLog.deleteMany({ mailbox: req.box._id });
  drop(req.box._id);
  counts.delete(String(req.box._id));
}));

// Which mailboxes are connected and who opens them, without a way to read them.
router.get('/manage', finalSay, route(async (req) => {
  const [boxes, people] = await Promise.all([
    Mailbox.find({ owner: req.companyOwnerId }).populate('people', 'name').sort('-shared address').lean(),
    User.find({ _id: { $in: await companyMembers(req.companyOwnerId) }, status: 'active' }).select('name email role').sort('name').lean(),
  ]);
  return { boxes: boxes.map((b) => ({ ...forList(b), people: b.people.map(({ _id, name }) => ({ _id, name })) })), people };
}));

// ─── Reading ─────────────────────────────────────────────────────────────────
const box = express.Router({ mergeParams: true });
router.use('/boxes/:id', async (req, res, next) => {
  try {
    req.box = await Mailbox.findOne({ _id: req.params.id, ...mine(req) }).select('+secret').lean();
    if (!req.box) throw fail(404, 'Mailbox not found, or it was not given to you.');
    next();
  } catch (err) { next(err); }
}, box);

const folder = (req) => {
  const path = req.query.folder;
  if (typeof path !== 'string' || !path || path.length > 300) throw fail(400, 'Choose a folder.');
  return path;
};
const uid = (req) => {
  if (!/^[1-9]\d{0,9}$/.test(req.params.uid)) throw fail(404, 'Email not found.');
  return req.params.uid;
};

box.get('/folders', route((req) => foldersOf(req.box)));

box.get('/messages', route(async (req) => {
  const page = Math.min(Math.max(Number.parseInt(req.query.page, 10) || 0, 0), 10000);
  const list = await listMessages(req.box, folder(req), { page, search: String(req.query.search || '').trim().slice(0, 100), unread: req.query.unread === '1' });
  if (!req.box.shared) return list;
  // In a shared mailbox it helps to see which colleague wrote an email.
  const logs = await MailLog.find({ mailbox: req.box._id, messageId: { $in: list.rows.map((r) => r.messageId).filter(Boolean) } }).select('messageId by').populate('by', 'name').lean();
  const sender = new Map(logs.map((l) => [l.messageId, l.by?.name]));
  return { ...list, rows: list.rows.map((r) => ({ ...r, sentBy: sender.get(r.messageId) || '' })) };
}));

box.get('/messages/:uid', route(async (req) => {
  const message = await readMessage(req.box, folder(req), uid(req));
  recount(req.box);
  return message;
}));

box.get('/messages/:uid/files/:part', async (req, res, next) => {
  try {
    if (!/^[\d.]{1,40}$/.test(req.params.part)) throw fail(404, 'This attachment was not found.');
    const file = await readFile(req.box, folder(req), uid(req), req.params.part);
    // Always a download, never opened as a page of the ERP.
    res.set({ 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` });
    res.send(file.data);
  } catch (err) { next(err); }
});

box.patch('/messages/:uid', route(async (req) => {
  await setFlags(req.box, folder(req), uid(req), pick(req.body, ['read', 'starred']));
  recount(req.box);
}));

box.post('/messages/:uid/move', route(async (req) => {
  if (!['inbox', 'archive', 'spam', 'trash'].includes(req.body.to)) throw fail(400, 'Choose where to move it.');
  await move(req.box, folder(req), uid(req), req.body.to);
  recount(req.box);
}));

// ─── Sending ─────────────────────────────────────────────────────────────────
box.post('/send', route((req) => sendMail(req), 201));

module.exports = router;
