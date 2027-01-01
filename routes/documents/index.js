// Letters, contracts, proposals and forms made from a template, and the files that people upload.
const express = require('express');
const readJson = require('../../utils/security/json');
const OfficeDocument = require('../../models/OfficeDocument');
const { protect } = require('../../middleware/auth');
const { isDateKey } = require('../../utils/calendar');
const { AREAS } = require('../../utils/documents/areas');
const { USES, areasOf, canSeeSalaries, documentsFor, fail, findDocument: find, managesPaper, mayChange, mayDelete, route, runsAccounts, runsHr, seesPrices, usesArea, usesDocuments } = require('../../utils/documents/access');
const { doc, keysIn, p, readContent } = require('../../utils/documents/content');
const { categoryList, readCategory, readUpload } = require('../../utils/documents/files');
const { addVersion, keepWriting, packed, removeDocument, startHistory } = require('../../utils/documents/history');
const { KINDS, LABELS, PAY_KEYS, PRICE_KEYS, fieldsFor, fillContent, mayUse, valuesFor } = require('../../utils/documents/records');
const { followsProjects } = require('../../utils/projects/access');
const { defaultPaper, readPaper } = require('../../utils/documents/paper');
const { saveNumbered } = require('../../utils/documents/number');
const store = require('../../utils/documents/store');
const { tellProject } = require('../../utils/documents/tell');
const { findTemplate } = require('../../utils/documents/templates');

const router = express.Router();
// Pictures and files travel inside the JSON, so the body is only read once somebody has signed in.
router.use(protect, (req, res, next) => (usesDocuments(req.user) ? next() : next(fail(403, 'Your login does not open documents.'))), readJson({ limit: '25mb' }));
router.use('/templates', require('./templates'));
router.use('/letterheads', require('./letterheads'));
router.use('/employees', require('./employees'));

const holds = (content, keys) => [...keysIn(content)].some((k) => keys.has(k));
const isId = (value) => /^[a-f\d]{24}$/i.test(String(value));
const PROJECT_AREAS = ['bd', 'projects'];
// Without the text, and without where the files are.
const LIST = '-content -own -file.key -sends.key';
const forList = (user) => (d) => ({ ...d, sends: undefined, sent: d.sends?.length || 0, seen: d.sends?.filter((s) => s.openedAt).length || 0, canEdit: mayChange(user, d), canDelete: mayDelete(user, d) });

router.get('/', route(async (req) => {
  const { about, record } = req.query;
  const one = about && isId(record) ? { about: String(about), record } : {};
  const documents = await OfficeDocument.find({ ...(await documentsFor(req)), ...one }).select(LIST).populate('createdBy updatedBy', 'name').sort('-updatedAt').limit(1000).lean();
  return {
    areas: areasOf(USES, req.user).map((key) => ({ key, label: AREAS[key].label })),
    canUpload: managesPaper(req.user),
    documents: documents.map(forList(req.user)),
    ...choices(req.user),
  };
}));

// What somebody can upload a file for, and which kinds there are.
function choices(user) {
  return {
    uploads: [mayUse(user, 'employee') && 'employee', followsProjects(user) && 'project', 'none'].filter(Boolean),
    categories: { employee: categoryList('employee').filter((c) => !c.pay || canSeeSalaries(user)), project: categoryList('project'), none: categoryList('none') },
    seesPrices: seesPrices(user),
    seesPay: canSeeSalaries(user),
  };
}

router.get('/records/:about', route(async (req) => {
  const { about } = req.params;
  if (about === 'none' || !mayUse(req.user, about)) throw fail(403, 'You cannot open these records.');
  return KINDS[about].list(req);
}));

router.post('/', route(async (req) => {
  const { template: id = 'blank', record = null } = req.body;
  const area = id === 'blank' ? req.body.area || areasOf(USES, req.user)[0] : null;
  if (area && !usesArea(req.user, area)) throw fail(403, 'Choose one of your own departments.');
  const template = id === 'blank' ? { _id: '', name: 'Empty document', area, about: 'none', letterhead: 'default', pay: false, content: doc(p()) } : await findTemplate(req, id);
  if (!mayUse(req.user, template.about)) throw fail(403, 'You cannot open the records that this template is filled from.');
  const { name: recordName, ...details } = await valuesFor(req, template.about, record, '');
  const document = new OfficeDocument({
    owner: req.companyOwnerId, area: template.area, template: String(template._id), templateName: id === 'blank' ? '' : template.name, about: template.about, record: template.about === 'none' ? null : record, recordName,
    name: String(req.body.name || '').trim() || [template.name, recordName].filter(Boolean).join(', ').slice(0, 140), letterhead: managesPaper(req.user) ? template.letterhead : 'none', onProject: template.about === 'project' && PROJECT_AREAS.includes(template.area), request: isId(req.body.request) ? req.body.request : null, pay: template.pay || holds(template.content, PAY_KEYS), prices: holds(template.content, PRICE_KEYS), createdBy: req.user._id, updatedBy: req.user._id,
  });
  document.fillIn = (number) => { document.content = fillContent(template.content, { ...details, values: { ...details.values, 'document.number': number } }); };
  await saveNumbered(document);
  await addVersion(document, req.user._id, { key: await packed(document) });
  return { _id: document._id };
}, 201));

// ─── Files that people upload ────────────────────────────────────────────────
const readDay = (value) => {
  if (!value) return null;
  if (!isDateKey(value)) throw fail(400, 'Choose a date.');
  return value;
};
// Who can open it, and what it is. Salaries and prices can only be marked by somebody who may see them.
function readDetails(req, document) {
  const { body, user } = req;
  if (body.name !== undefined) document.name = body.name;
  if (body.category !== undefined) document.category = readCategory(document.about, body.category);
  if (body.expiresOn !== undefined) document.expiresOn = readDay(body.expiresOn);
  if (typeof body.pay === 'boolean' && canSeeSalaries(user)) document.pay = body.pay || (document.kind === 'written' && holds(document.content, PAY_KEYS));
  if (typeof body.prices === 'boolean' && document.onProject && seesPrices(user)) document.prices = body.prices || (document.kind === 'written' && holds(document.content, PRICE_KEYS));
  if (typeof body.team === 'boolean' && document.onProject) document.team = body.team;
  if (document.prices || document.pay) document.team = false;
}

router.post('/upload', route(async (req) => {
  const { about = 'none', record = null } = req.body;
  if (about === 'employee' ? !mayUse(req.user, 'employee') : about === 'project' ? !followsProjects(req.user) : about !== 'none') throw fail(403, 'You cannot upload files here.');
  const found = about === 'none' ? null : isId(record) && (await KINDS[about].load(req, record));
  if (about !== 'none' && !found) throw fail(404, 'This record was not found, or it is not yours.');
  const area = about === 'employee' ? (usesArea(req.user, 'hr') ? 'hr' : 'accounts') : about === 'project' ? (usesArea(req.user, 'projects') ? 'projects' : 'bd') : req.body.area || areasOf(USES, req.user)[0];
  if (!usesArea(req.user, area)) throw fail(403, 'Choose one of your own departments.');
  const { data, meta } = readUpload(req.body.file);
  const document = new OfficeDocument({ owner: req.companyOwnerId, area, about, record: found ? record : null, recordName: found?.name || '', kind: 'file', letterhead: 'none', onProject: about === 'project', createdBy: req.user._id, updatedBy: req.user._id });
  readDetails(req, document);
  if (!String(document.name || '').trim()) document.name = meta.name.replace(/\.[^.]+$/, '');
  if (!document.category) document.category = 'other';
  document.number = 'new';
  await document.validate();
  document.file = { ...meta, key: await store.put(data) };
  await saveNumbered(document);
  await addVersion(document, req.user._id, { key: document.file.key });
  if (document.onProject) await tellProject(req, document, 'added');
  return { _id: document._id };
}, 201));

const seenOf = (d) => ({ updatedAt: d.updatedAt });
const NEWER = 'Somebody else changed this document in the meantime. Reload it to see their version.';
// `seen` is when the writer's copy was last saved, so two people never overwrite each other without noticing.
async function changing(req) {
  const document = await find(req, true);
  if (document.status === 'final') throw fail(409, 'This document is final. Open it for changes first.');
  if (req.body.seen && new Date(req.body.seen).getTime() !== document.updatedAt.getTime()) throw fail(409, NEWER);
  return document;
}
async function saveOnce(document, by, keys = []) {
  document.updatedBy = by;
  document.$where = { updatedAt: document.updatedAt };
  try {
    await document.save();
  } catch (err) {
    await store.remove(...keys);
    throw err.name === 'DocumentNotFoundError' ? fail(409, NEWER) : err;
  }
}

router.get('/:id', route(async (req) => {
  const found = await find(req);
  const document = (await found.populate([{ path: 'createdBy updatedBy finalBy sends.by', select: 'name' }, { path: 'sends.employee', select: 'employeeName' }])).toObject();
  const canEdit = mayChange(req.user, document);
  // The letterhead is not for everybody, so a draft that others write on is on empty paper.
  if (document.status === 'draft' && document.letterhead !== 'own' && !managesPaper(req.user)) document.letterhead = 'none';
  // The record can be gone, or belong to somebody else by now; the document stays as it was written.
  const details = canEdit && document.kind === 'written' && document.status === 'draft' ? await valuesFor(req, document.about, document.record, document.number).catch(() => valuesFor(req, 'none', null, document.number)) : { values: {} };
  const { own, file, sends, ...rest } = document;
  return {
    document: { ...rest, file: file && { name: file.name, type: file.type, size: file.size }, hasOwn: !!own, canEdit, canDelete: mayDelete(req.user, document) },
    sends: sends.map((s) => ({ _id: s._id, employee: s.employee?.employeeName || 'Former employee', by: s.by?.name, at: s.at, emailed: s.emailed, openedAt: s.openedAt })),
    canSend: canEdit && (runsHr(req.user) || runsAccounts(req.user)),
    details: fieldsFor(req.user, document.about).filter((f) => details.values[f.key]).map((f) => ({ key: f.key, label: f.label, pay: f.pay, prices: PRICE_KEYS.has(f.key), value: details.values[f.key] })),
    labels: LABELS,
    ...choices(req.user),
  };
}));

router.put('/:id', route(async (req) => {
  const document = await changing(req);
  readDetails(req, document);
  const writes = req.body.content !== undefined;
  if (document.kind === 'written') {
    if (writes) await startHistory(document);
    if (req.body.letterhead === 'own' ? document.own : req.body.letterhead !== undefined) document.letterhead = req.body.letterhead === 'own' ? 'own' : await readPaper(req, req.body.letterhead, document.letterhead);
    if (!managesPaper(req.user) && document.letterhead !== 'own') document.letterhead = 'none';
    if (writes) {
      document.content = readContent(req.body.content);
      if (holds(document.content, PAY_KEYS)) document.pay = true;
      if (holds(document.content, PRICE_KEYS)) document.prices = true;
    }
    if (req.body.pay === true) {
      if (!canSeeSalaries(req.user)) throw fail(403, 'You cannot put salaries in a document.');
      document.pay = true;
    }
  } else if (writes) throw fail(409, NEWER);
  await document.validate();
  const key = writes ? await packed(document) : null;
  await saveOnce(document, req.user._id, [key]);
  if (key) await keepWriting(document, req.user._id, key);
  return seenOf(document);
}));

// A newer file in the place of what was there.
router.post('/:id/file', route(async (req) => {
  const document = await changing(req);
  await startHistory(document);
  const { data, meta } = readUpload(req.body.file);
  const key = await store.put(data);
  document.set({ kind: 'file', content: null, letterhead: 'none', file: { ...meta, key } });
  await saveOnce(document, req.user._id, [key]);
  await addVersion(document, req.user._id, { key, note: String(req.body.note || '').trim().slice(0, 200) });
  if (document.onProject) await tellProject(req, document, 'uploaded a new version of');
  return seenOf(document);
}));

// The text of an uploaded file, read by the browser, to go on with in the editor. The file stays in the history.
const LOOK = 3.5 * 1024 * 1024;
const readOwn = (paper) => {
  if (!paper) return null;
  const { width, height, margins = {}, first, next = '' } = paper;
  const m = Object.fromEntries(['top', 'right', 'bottom', 'left'].map((k) => [k, Number(margins[k])]));
  const numbers = [Number(width), Number(height), ...Object.values(m)];
  if (numbers.some((n) => !Number.isFinite(n) || n < 0 || n > 450) || height - m.top - m.bottom < 60 || width - m.left - m.right < 60) return null;
  if (typeof first !== 'string' || typeof next !== 'string' || !first || first.length > LOOK || next.length > LOOK) return null;
  return { look: { first, next }, width: Number(width), height: Number(height), margins: m };
};
router.post('/:id/edit', route(async (req) => {
  const document = await changing(req);
  if (document.kind !== 'file' || !['docx', 'pdf'].includes(document.file.type)) throw fail(409, 'Only a Word file or a PDF can be edited here.');
  const content = readContent(req.body.content);
  const own = document.file.type === 'docx' ? readOwn(req.body.paper) : null;
  const old = document.own;
  const look = own && (await store.putJson(own.look));
  document.set({ kind: 'written', content, letterhead: own ? 'own' : 'none', own: own ? { ...own, look, key: document.file.key } : null, file: null });
  const key = await packed(document);
  await saveOnce(document, req.user._id, [key, look]);
  if (old?.look) await store.remove(old.look);
  await addVersion(document, req.user._id, { key, note: 'Opened in the editor' });
  return seenOf(document);
}));

router.get('/:id/paper', route(async (req) => {
  const { own } = await find(req);
  if (!own) throw fail(404, 'This document has no paper of its own.');
  return { _id: `${req.params.id}/own`, kind: 'word', width: own.width, height: own.height, margins: own.margins, ...(await store.getJson(own.look)) };
}));

router.use('/:id', require('./versions'));
router.use('/:id', require('./send'));

// A final document cannot be changed by accident, and keeps the letterhead it was made on.
router.post('/:id/final', route(async (req) => {
  const document = await find(req, true);
  if (document.status === 'final') return;
  if (!managesPaper(req.user) && document.letterhead !== 'own') document.letterhead = 'none';
  if (document.letterhead === 'default') document.letterhead = (await defaultPaper(req.companyOwnerId)) || 'none';
  document.set({ status: 'final', finalBy: req.user._id, finalAt: new Date() });
  await document.save();
}));
router.post('/:id/reopen', route(async (req) => {
  const document = await find(req, true);
  document.set({ status: 'draft', finalBy: null, finalAt: null });
  await document.save();
}));

router.post('/:id/copy', route(async (req) => {
  const { _id, number, createdAt, updatedAt, version, sends, request, own, ...rest } = (await find(req)).toObject();
  if (!usesArea(req.user, rest.area)) throw fail(403, 'You cannot make documents for this department.');
  if (rest.letterhead !== 'own' && !managesPaper(req.user)) rest.letterhead = 'none';
  const copy = new OfficeDocument({ ...rest, name: `${rest.name.slice(0, 133)} (copy)`, status: 'draft', finalBy: null, finalAt: null, fromEmployee: false, createdBy: req.user._id, updatedBy: req.user._id });
  // Its own files, so that deleting one of the two leaves the other as it is.
  if (rest.file) copy.file = { ...rest.file, key: await store.put(await store.get(rest.file.key)) };
  if (own) copy.own = { ...own, look: await store.put(await store.get(own.look)), key: await store.put(await store.get(own.key)) };
  await saveNumbered(copy);
  await addVersion(copy, req.user._id, { key: copy.kind === 'file' ? copy.file.key : await packed(copy), note: `Copy of ${number}` });
  return { _id: copy._id };
}, 201));

router.delete('/:id', route(async (req) => {
  const document = await find(req, true);
  if (!mayDelete(req.user, document)) throw fail(403, 'Only its author or the head of the department can delete this document.');
  if (document.status === 'final') throw fail(409, 'This document is final. Open it for changes first if you really want to delete it.');
  await removeDocument(document);
}));

module.exports = router;
