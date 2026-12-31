// Letters, contracts, proposals and forms: made from a template, filled from the ERP, written in the editor.
const express = require('express');
const OfficeDocument = require('../../models/OfficeDocument');
const { protect } = require('../../middleware/auth');
const { todayKey } = require('../../utils/calendar');
const { AREAS } = require('../../utils/documents/areas');
const { canSeeSalaries, documentsFor, fail, managesPaper, pick, route, runsArea, same, usesArea, usesDocuments, USES, areasOf } = require('../../utils/documents/access');
const { doc, keysIn, p, readContent } = require('../../utils/documents/content');
const { KINDS, LABELS, PAY_KEYS, fieldsFor, fillContent, mayUse, valuesFor } = require('../../utils/documents/records');
const { defaultPaper, readPaper } = require('../../utils/documents/paper');
const { findTemplate } = require('../../utils/documents/templates');

const router = express.Router();
// Pictures travel inside the text, so the body is only read once somebody has signed in.
router.use(protect, (req, res, next) => (usesDocuments(req.user) ? next() : next(fail(403, 'Your login does not open documents.'))), express.json({ limit: '25mb' }));
router.use('/templates', require('./templates'));
router.use('/letterheads', require('./letterheads'));

const holdsPay = (content) => [...keysIn(content)].some((k) => PAY_KEYS.has(k));
const mayChange = (user, d) => same(d.createdBy, user) || runsArea(user, d.area);

const LIST = '-content';
router.get('/', route(async (req) => {
  const documents = await OfficeDocument.find(documentsFor(req)).select(LIST).populate('createdBy', 'name').sort('-updatedAt').limit(1000).lean();
  return {
    areas: areasOf(USES, req.user).map((key) => ({ key, label: AREAS[key].label })),
    canUpload: managesPaper(req.user),
    documents: documents.map((d) => ({ ...d, canEdit: mayChange(req.user, d) })),
  };
}));

router.get('/records/:about', route(async (req) => {
  const { about } = req.params;
  if (about === 'none' || !mayUse(req.user, about)) throw fail(403, 'You cannot open these records.');
  return KINDS[about].list(req);
}));

// The next number of the department this year. Two people writing at once cannot get the same one.
async function saveNumbered(document) {
  const prefix = `${AREAS[document.area].code}-${todayKey().slice(0, 4)}-`;
  for (let tries = 0; tries < 6; tries += 1) {
    const last = await OfficeDocument.find({ owner: document.owner, number: { $regex: `^${prefix}` } }).sort({ number: -1 }).collation({ locale: 'en', numericOrdering: true }).limit(1).select('number').lean();
    document.number = `${prefix}${String(Number(last[0]?.number.slice(prefix.length) || 0) + 1).padStart(4, '0')}`;
    await document.fillIn?.(document.number);
    try {
      return await document.save();
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw fail(409, 'Somebody else is making documents at this moment. Please try again.');
}

router.post('/', route(async (req) => {
  const { template: id = 'blank', record = null } = req.body;
  const area = id === 'blank' ? req.body.area || areasOf(USES, req.user)[0] : null;
  if (area && !usesArea(req.user, area)) throw fail(403, 'Choose one of your own departments.');
  const template = id === 'blank' ? { _id: '', name: 'Empty document', area, about: 'none', letterhead: 'default', pay: false, content: doc(p()) } : await findTemplate(req, id);
  if (!mayUse(req.user, template.about)) throw fail(403, 'You cannot open the records that this template is filled from.');
  const { name: recordName, ...details } = await valuesFor(req, template.about, record, '');
  const document = new OfficeDocument({
    owner: req.companyOwnerId, area: template.area, template: String(template._id), templateName: id === 'blank' ? '' : template.name, about: template.about, record: template.about === 'none' ? null : record, recordName,
    name: String(req.body.name || '').trim() || [template.name, recordName].filter(Boolean).join(', ').slice(0, 140), letterhead: template.letterhead, pay: template.pay || holdsPay(template.content), createdBy: req.user._id, updatedBy: req.user._id,
  });
  document.fillIn = (number) => { document.content = fillContent(template.content, { ...details, values: { ...details.values, 'document.number': number } }); };
  await saveNumbered(document);
  return { _id: document._id };
}, 201));

const find = async (req, change = false) => {
  const document = await OfficeDocument.findOne({ _id: req.params.id, ...documentsFor(req) });
  if (!document) throw fail(404, 'Document not found, or it is not yours to open.');
  if (change && !mayChange(req.user, document)) throw fail(403, 'Only its author or the head of the department can change this document.');
  return document;
};

router.get('/:id', route(async (req) => {
  const document = (await (await find(req)).populate('createdBy updatedBy finalBy', 'name')).toObject();
  const canEdit = mayChange(req.user, document);
  // The record can be gone, or belong to somebody else by now; the document stays as it was written.
  const details = canEdit && document.status === 'draft' ? await valuesFor(req, document.about, document.record, document.number).catch(() => valuesFor(req, 'none', null, document.number)) : { values: {} };
  return {
    document: { ...document, canEdit },
    details: fieldsFor(req.user, document.about).filter((f) => details.values[f.key]).map((f) => ({ key: f.key, label: f.label, pay: f.pay, value: details.values[f.key] })),
    labels: LABELS,
  };
}));

// `seen` is when the writer's copy was last saved, so two people never overwrite each other without noticing.
router.put('/:id', route(async (req) => {
  const document = await find(req, true);
  if (document.status === 'final') throw fail(409, 'This document is final. Open it for changes first.');
  if (req.body.seen && new Date(req.body.seen).getTime() !== document.updatedAt.getTime()) throw fail(409, 'Somebody else changed this document in the meantime. Reload it to see their version.');
  document.set(pick(req.body, ['name']));
  if (req.body.letterhead !== undefined) document.letterhead = await readPaper(req, req.body.letterhead);
  if (req.body.content !== undefined) {
    document.content = readContent(req.body.content);
    if (holdsPay(document.content)) document.pay = true;
  }
  if (req.body.pay === true) {
    if (!canSeeSalaries(req.user)) throw fail(403, 'You cannot put salaries in a document.');
    document.pay = true;
  }
  document.updatedBy = req.user._id;
  const before = document.updatedAt;
  document.$where = { updatedAt: before };
  try {
    await document.save();
  } catch (err) {
    if (err.name === 'DocumentNotFoundError') throw fail(409, 'Somebody else changed this document in the meantime. Reload it to see their version.');
    throw err;
  }
  return { updatedAt: document.updatedAt };
}));

// A final document cannot be changed by accident, and keeps the letterhead it was made on.
router.post('/:id/final', route(async (req) => {
  const document = await find(req, true);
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
  const { _id, number, createdAt, updatedAt, ...rest } = (await find(req)).toObject();
  if (!usesArea(req.user, rest.area)) throw fail(403, 'You cannot make documents for this department.');
  const copy = new OfficeDocument({ ...rest, name: `${rest.name.slice(0, 133)} (copy)`, status: 'draft', finalBy: null, finalAt: null, createdBy: req.user._id, updatedBy: req.user._id });
  await saveNumbered(copy);
  return { _id: copy._id };
}, 201));

router.delete('/:id', route(async (req) => {
  const document = await find(req, true);
  if (document.status === 'final') throw fail(409, 'This document is final. Open it for changes first if you really want to delete it.');
  await document.deleteOne();
}));

module.exports = router;
