// Asking to take a list out or bring one in, and the answer.
const { promisify } = require('util');
const zlib = require('zlib');
const DataRequest = require('../../models/DataRequest');
const User = require('../../models/User');
const { addDesignation } = require('../../middleware/auth');
const { fail } = require('../hr/access');
const { tellUsers } = require('../notify');
const { FULL_ACCESS_ROLES, hasFullAccess } = require('../roles');
const { countRows, exportTable, readDays } = require('./exporting');
const { importTable } = require('./importing');
const { byKey, canBring, canSee } = require('./sets');

const DAYS = 7; // to download an export
const STUCK = 10 * 60 * 1000; // an import the server was stopped in the middle of can be answered again
const pack = async (data) => promisify(zlib.gzip)(JSON.stringify(data));
const unpack = async (content) => JSON.parse(await promisify(zlib.gunzip)(content));
const text = (value, max) => String(value || '').trim().slice(0, max);
const until = () => new Date(Date.now() + DAYS * 24 * 60 * 60 * 1000);
const deciders = (owner) => User.find({ $or: [{ _id: owner }, { companyOwner: owner }], role: { $in: FULL_ACCESS_ROLES }, status: 'active' }).distinct('_id');

function setFor(user, key, kind) {
  const set = byKey.get(String(key));
  if (!set || !canSee(set, user)) throw fail(403, 'You do not have this list.');
  if (kind === 'import' && !canBring(set, user)) throw fail(403, set.why || 'You cannot bring rows into this list.');
  return set;
}

const shape = (r) => ({ _id: r._id, kind: r.kind, set: r.list, label: r.label, note: r.note, from: r.from, to: r.to, by: r.by?.name ? { _id: r.by._id, name: r.by.name } : null, count: r.count, fileName: r.fileName, status: r.status, answeredBy: r.answeredBy?.name || '', answeredAt: r.answeredAt, comment: r.comment, until: r.until, downloads: r.downloads, result: r.result?.added === undefined ? null : r.result, createdAt: r.createdAt });

async function ask(req, fields) {
  const waiting = await DataRequest.countDocuments({ by: req.user._id, status: 'waiting' });
  if (waiting >= 20) throw fail(400, 'You have 20 requests waiting. Wait for an answer, or take one back.');
  const request = await DataRequest.create({ owner: req.companyOwnerId, by: req.user._id, ...fields });
  await tellUsers(req.companyOwnerId, await deciders(req.companyOwnerId), {
    title: `${req.user.name} asks to ${request.kind} ${request.label}`,
    message: [`${request.count} rows.`, request.note].filter(Boolean).join(' '),
    link: `/data?tab=requests&open=${request._id}`,
  });
  return shape(request);
}
// The people who decide do it at once. It is written down all the same.
const noted = (req, fields) => DataRequest.create({ owner: req.companyOwnerId, by: req.user._id, answeredBy: req.user._id, answeredAt: new Date(), ...fields }).then(shape);

async function askExport(req, body) {
  const set = setFor(req.user, body.set, 'export');
  const days = set.days ? readDays(body) : readDays({});
  const count = await countRows(req, set, days);
  if (!count) throw fail(400, 'There is nothing to export here.');
  const fields = { kind: 'export', list: set.key, label: set.label, note: text(body.note, 500), ...days, count };
  return hasFullAccess(req.user) ? noted(req, { ...fields, status: 'approved', until: until() }) : ask(req, fields);
}

// The figures of one page, as that person has them on their screen.
async function askPage(req, body) {
  const { headers, rows } = body;
  const cell = (c) => c === null || ['string', 'number', 'boolean'].includes(typeof c);
  if (!Array.isArray(headers) || !Array.isArray(rows) || !rows.length || rows.length > 50000 || ![headers, ...rows].every((r) => Array.isArray(r) && r.length <= 200 && r.every(cell))) throw fail(400, 'There is nothing to export here.');
  const fields = { kind: 'export', list: 'page', label: text(body.label, 120) || 'Figures of a page', note: text(body.note, 500), fileName: text(body.fileName, 200), count: rows.length };
  if (hasFullAccess(req.user)) return noted(req, { ...fields, status: 'approved', until: new Date(), downloads: 1, lastDownloadAt: new Date() });
  return ask(req, { ...fields, content: await pack({ headers, rows }) });
}

const tableOf = (body) => ({ headers: body.headers, rows: body.rows });
const check = (req, body) => importTable(req, setFor(req.user, body.set, 'import'), tableOf(body));

async function askImport(req, body) {
  const set = setFor(req.user, body.set, 'import');
  const table = tableOf(body);
  const fields = { kind: 'import', list: set.key, label: set.label, note: text(body.note, 500), fileName: text(body.fileName, 200) };
  if (hasFullAccess(req.user)) {
    const { added, changed, skipped, problems, rows } = await importTable(req, set, table, { save: true });
    return noted(req, { ...fields, count: rows, status: 'done', result: { added, changed, skipped, problems: problems.slice(0, 500) } });
  }
  const seen = await importTable(req, set, table);
  if (!seen.added && !seen.changed) throw fail(400, 'Nothing in this file would be added or changed.');
  return ask(req, { ...fields, count: seen.added + seen.changed, content: await pack(table) });
}

// The request is carried out as the person who asked, with what they may see and change today.
async function asAsker(request, approver) {
  const user = await User.findById(request.by?._id || request.by).select('-password');
  if (!user || user.status !== 'active') throw fail(409, 'The login of the person who asked is no longer active.');
  await addDesignation(user);
  return { user, companyOwnerId: request.owner, approvedBy: approver?._id };
}

const find = (req, id, extra = {}) => DataRequest.findOne({ _id: id, owner: req.companyOwnerId, ...extra });
const missing = () => fail(404, 'This request is no longer there.');

// What the person who decides gets to see first.
async function preview(req, id) {
  const request = await find(req, id).select('+content').populate('by answeredBy', 'name');
  if (!request) throw missing();
  const data = { request: shape(request) };
  if (request.status !== 'waiting') return data;
  const table = ({ columns, rows }) => ({ headers: columns.map((c) => c.label), rows: rows.slice(0, 20) });
  if (request.list === 'page') {
    const { headers, rows } = await unpack(request.content);
    return { ...data, table: { headers, rows: rows.slice(0, 20) } };
  }
  const asker = await asAsker(request);
  const set = setFor(asker.user, request.list, request.kind);
  if (request.kind === 'export') return { ...data, count: await countRows(asker, set, request), table: table(await exportTable(asker, set, request, 20)) };
  return { ...data, check: await importTable(asker, set, await unpack(request.content)) };
}

async function decide(req, id, { decision, comment }) {
  if (!['approved', 'rejected'].includes(decision)) throw fail(400, 'Choose yes or no.');
  const answer = { answeredBy: req.user._id, answeredAt: new Date(), comment: text(comment, 500) };
  if (decision === 'rejected' && !answer.comment) throw fail(400, 'Say why, so they know what to change.');
  const open = { $or: [{ status: 'waiting' }, { status: 'saving', updatedAt: { $lt: new Date(Date.now() - STUCK) } }] };
  const request = await DataRequest.findOneAndUpdate({ _id: id, owner: req.companyOwnerId, ...open }, { $set: { status: 'saving' } }, { new: true }).select('+content');
  if (!request) throw fail(409, 'This request was already answered, or taken back.');
  try {
    if (decision === 'rejected') request.set({ status: 'rejected', content: null });
    else {
      const asker = await asAsker(request, req.user);
      const set = request.list === 'page' ? null : setFor(asker.user, request.list, request.kind);
      if (request.kind === 'export') request.set({ status: 'approved', until: until() });
      else {
        const { added, changed, skipped, problems } = await importTable(asker, set, await unpack(request.content), { save: true });
        request.set({ status: 'done', content: null, result: { added, changed, skipped, problems: problems.slice(0, 500) } });
      }
    }
    request.set(answer);
    await request.save();
  } catch (err) {
    await DataRequest.updateOne({ _id: id, status: 'saving' }, { $set: { status: 'waiting' } });
    throw err;
  }
  const what = `Your ${request.kind} of ${request.label}`;
  const { result } = request;
  const title = decision === 'rejected' ? `${what} was not approved` : request.kind === 'export' ? `${what} is ready to download` : `${what} is approved and saved`;
  const message = [request.kind === 'import' && decision === 'approved' && `${result.added} added, ${result.changed} changed${result.problems.length ? `, ${result.problems.length} left out` : ''}.`, request.kind === 'export' && decision === 'approved' && `You can download it for ${DAYS} days.`, answer.comment].filter(Boolean).join(' ');
  await tellUsers(req.companyOwnerId, [request.by], { title, message, link: `/data?tab=requests&open=${request._id}` });
  return shape(await request.populate('by answeredBy', 'name'));
}

async function download(req, id) {
  const request = await find(req, id, { by: req.user._id, kind: 'export', status: 'approved' }).select('+content');
  if (!request) throw fail(404, 'This is not ready to download.');
  if (request.until < new Date()) throw fail(410, 'The days to download this are over. Ask again.');
  let table;
  if (request.list === 'page') {
    const { headers, rows } = await unpack(request.content);
    table = { label: request.label, columns: headers.map((label) => ({ label: String(label ?? ''), kind: 'text' })), rows };
  } else table = await exportTable(req, setFor(req.user, request.list, 'export'), request);
  await DataRequest.updateOne({ _id: id }, { $inc: { downloads: 1 }, $set: { lastDownloadAt: new Date() } });
  return { ...table, fileName: request.fileName };
}

async function takeBack(req, id) {
  const request = await DataRequest.findOneAndUpdate({ _id: id, by: req.user._id, status: 'waiting' }, { $set: { status: 'cancelled', content: null } }, { new: true });
  if (!request) throw fail(409, 'This request was already answered.');
  return shape(request);
}

async function listRequests(req) {
  const owner = req.companyOwnerId;
  await DataRequest.updateMany({ owner, until: { $lt: new Date() }, content: { $ne: null } }, { $set: { content: null } });
  const get = (filter, sort, limit) => DataRequest.find({ owner, ...filter }).populate('by answeredBy', 'name').sort(sort).limit(limit).lean().then((rows) => rows.map(shape));
  const full = hasFullAccess(req.user);
  const stuck = { status: 'saving', updatedAt: { $lt: new Date(Date.now() - STUCK) } };
  const [waiting, mine, others] = await Promise.all([
    full ? get({ $or: [{ status: 'waiting' }, stuck] }, 'createdAt', 200) : [],
    get({ by: req.user._id }, '-createdAt', 50),
    full ? get({ by: { $ne: req.user._id }, status: { $nin: ['waiting', 'saving'] } }, '-createdAt', 200) : [],
  ]);
  return { waiting, mine, others };
}

// For the page with all approvals.
async function dataWaitingFor(user, owner) {
  if (!hasFullAccess(user)) return [];
  const rows = await DataRequest.find({ owner, status: 'waiting' }).populate('by', 'name').sort('createdAt').lean();
  return rows.map((r) => ({ _id: r._id, kind: r.kind, title: `${r.kind === 'export' ? 'Export' : 'Import'} of ${r.label} (${r.count} rows)`, by: r.by?.name || '', at: r.createdAt, href: `/data?tab=requests&open=${r._id}` }));
}

module.exports = { askExport, askImport, askPage, check, dataWaitingFor, decide, download, listRequests, preview, takeBack };
