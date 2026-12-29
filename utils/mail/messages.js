// Reads folders and messages, in the shape the Email page needs.
const { fail } = require('../hr/access');
const { inFolder, use } = require('./client');

const PAGE = 25;
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_PICTURES = 5 * 1024 * 1024; // pictures inside the text, together
const MAX_FILE = 50 * 1024 * 1024; // the largest email Hostinger accepts

const KINDS = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Junk': 'spam', '\\Trash': 'trash', '\\Archive': 'archive' };
const NAMES = { inbox: 'inbox', sent: 'sent', 'sent items': 'sent', 'sent messages': 'sent', drafts: 'drafts', junk: 'spam', spam: 'spam', 'junk e-mail': 'spam', trash: 'trash', 'deleted items': 'trash', archive: 'archive' };
const ORDER = ['inbox', 'sent', 'drafts', 'archive', 'spam', 'trash'];

const listFolders = async (client) => {
  const seen = new Set();
  return (await client.list())
    .filter((f) => !f.flags?.has('\\Noselect'))
    .map((f) => ({ path: f.path, name: f.name, marked: KINDS[f.specialUse], kind: KINDS[f.specialUse] || NAMES[f.name.toLowerCase()] || null }))
    // The server's own mark wins over a folder that only has a likely name.
    .sort((a, b) => !!b.marked - !!a.marked)
    .map(({ marked, ...f }) => {
      const kind = f.kind && !seen.has(f.kind) ? f.kind : null;
      seen.add(f.kind);
      return { ...f, kind };
    })
    .sort((a, b) => (ORDER.indexOf(a.kind) + 1 || 99) - (ORDER.indexOf(b.kind) + 1 || 99) || a.name.localeCompare(b.name));
};
const foldersOf = (mailbox) => use(mailbox, listFolders);
const folderOf = async (mailbox, kind) => (await foldersOf(mailbox)).find((f) => f.kind === kind)?.path || null;
const unreadIn = (mailbox) => use(mailbox, async (client) => (await client.status('INBOX', { unseen: true })).unseen || 0);

const people = (list) => (list || []).filter((p) => p.address).map((p) => ({ name: p.name || '', address: p.address }));

// The parts of a message: its text, its HTML and everything else.
function partsOf(structure) {
  const found = { text: null, html: null, files: [] };
  const walk = (node, isRoot) => {
    if (node.childNodes?.length && node.type !== 'message/rfc822') return node.childNodes.forEach((n) => walk(n, false));
    const part = node.part || (isRoot ? '1' : null);
    if (!part) return;
    const name = node.dispositionParameters?.filename || node.parameters?.name || '';
    const isText = node.disposition !== 'attachment' && !name;
    if (isText && node.type === 'text/plain' && !found.text) found.text = { part, size: node.size };
    else if (isText && node.type === 'text/html' && !found.html) found.html = { part, size: node.size };
    else if (!node.type?.startsWith('multipart/')) {
      const cid = String(node.id || '').replace(/^<|>$/g, '');
      const extension = node.type === 'message/rfc822' ? 'eml' : (node.type || '').split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
      found.files.push({ part, name: name || `file-${part}.${extension}`, type: node.type || '', size: Math.round((node.size || 0) * (node.encoding === 'base64' ? 0.73 : 1)), cid, inline: node.disposition !== 'attachment' && !!cid });
    }
  };
  if (structure) walk(structure, true);
  return found;
}

const summary = (m) => ({
  uid: m.uid,
  messageId: m.envelope?.messageId || '',
  subject: m.envelope?.subject || '',
  from: people(m.envelope?.from),
  to: people(m.envelope?.to),
  date: m.envelope?.date && !Number.isNaN(m.envelope.date.getTime()) ? m.envelope.date : m.internalDate || null,
  read: m.flags.has('\\Seen'),
  starred: m.flags.has('\\Flagged'),
  answered: m.flags.has('\\Answered'),
  files: partsOf(m.bodyStructure).files.filter((f) => !f.inline).length,
});

const WANTED = { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true };

const listMessages = (mailbox, folder, { page = 0, search = '', unread = false }) =>
  inFolder(mailbox, folder, async (client) => {
    await client.noop(); // a folder that was already open only now hears about new emails
    if (!search && !unread) {
      const total = client.mailbox.exists;
      const end = total - page * PAGE;
      const rows = end > 0 ? await client.fetchAll(`${Math.max(end - PAGE + 1, 1)}:${end}`, WANTED) : [];
      return { total, pageSize: PAGE, rows: rows.map(summary).reverse() };
    }
    const uids = (await client.search({ ...(search && { text: search }), ...(unread && { seen: false }) }, { uid: true })) || [];
    uids.sort((a, b) => b - a);
    const wanted = uids.slice(page * PAGE, (page + 1) * PAGE);
    const rows = wanted.length ? await client.fetchAll(wanted.join(','), WANTED, { uid: true }) : [];
    return { total: uids.length, pageSize: PAGE, rows: rows.map(summary).sort((a, b) => b.uid - a.uid) };
  });

async function readPart(client, uid, part, maxBytes) {
  const { content } = await client.download(String(uid), part, { uid: true, maxBytes });
  if (!content) return Buffer.alloc(0);
  const chunks = [];
  for await (const chunk of content) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const gone = () => fail(404, 'This email is no longer in this folder.');

const readMessage = (mailbox, folder, uid) =>
  inFolder(mailbox, folder, async (client) => {
    const m = await client.fetchOne(String(uid), { ...WANTED, headers: ['references'] }, { uid: true });
    if (!m) throw gone();
    const parts = partsOf(m.bodyStructure);
    const text = parts.text ? (await readPart(client, uid, parts.text.part, MAX_TEXT)).toString('utf8') : '';
    let html = parts.html ? (await readPart(client, uid, parts.html.part, MAX_TEXT)).toString('utf8') : '';
    let room = MAX_PICTURES;
    const shown = new Set();
    for (const f of parts.files.filter((x) => x.cid && /^image\/(png|jpe?g|gif|webp)$/i.test(x.type) && html.includes(`cid:${x.cid}`))) {
      if (f.size > room) continue;
      const data = await readPart(client, uid, f.part, room);
      room -= data.length;
      html = html.split(`cid:${f.cid}`).join(`data:${f.type};base64,${data.toString('base64')}`);
      shown.add(f.part);
    }
    if (!m.flags.has('\\Seen')) await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
    const references = String(m.headers || '').replace(/^references:/i, '').match(/<[^<>\s]+>/g) || [];
    return {
      ...summary(m),
      read: true,
      cc: people(m.envelope?.cc),
      bcc: people(m.envelope?.bcc),
      replyTo: people(m.envelope?.replyTo),
      references,
      text,
      html,
      cut: Math.max(parts.html?.size || 0, parts.html ? 0 : parts.text?.size || 0) > MAX_TEXT,
      attachments: parts.files.filter((f) => !shown.has(f.part)).map(({ part, name, type, size }) => ({ part, name, type, size })),
    };
  });

const readFile = (mailbox, folder, uid, part) =>
  inFolder(mailbox, folder, async (client) => {
    const m = await client.fetchOne(String(uid), { bodyStructure: true }, { uid: true });
    if (!m) throw gone();
    const file = partsOf(m.bodyStructure).files.find((f) => f.part === part);
    if (!file) throw fail(404, 'This attachment was not found.');
    return { ...file, data: await readPart(client, uid, part, MAX_FILE) };
  });

const FLAGS = { read: '\\Seen', starred: '\\Flagged' };
const setFlags = (mailbox, folder, uid, changes) =>
  inFolder(mailbox, folder, async (client) => {
    for (const [name, flag] of Object.entries(FLAGS)) {
      if (typeof changes[name] !== 'boolean') continue;
      await (changes[name] ? client.messageFlagsAdd(String(uid), [flag], { uid: true }) : client.messageFlagsRemove(String(uid), [flag], { uid: true }));
    }
  });

const setAnswered = (mailbox, folder, uid) => inFolder(mailbox, folder, (client) => client.messageFlagsAdd(uid, ['\\Answered'], { uid: true }));

async function move(mailbox, folder, uid, kind) {
  const target = await folderOf(mailbox, kind);
  if (!target) throw fail(409, `This mailbox has no ${kind} folder. Add one in the webmail first.`);
  if (target === folder) throw fail(409, 'It is already there.');
  const moved = await inFolder(mailbox, folder, (client) => client.messageMove(String(uid), target, { uid: true }));
  if (!moved) throw gone();
}

module.exports = { folderOf, foldersOf, listMessages, move, readFile, readMessage, setAnswered, setFlags, unreadIn };
