// An employee's own documents: what HR or Accounts sent them, what they handed in, and the files of their projects.
const express = require('express');
const readJson = require('../utils/security/json');
const DeskRequest = require('../models/DeskRequest');
const DocumentVersion = require('../models/DocumentVersion');
const Employee = require('../models/Employee');
const OfficeDocument = require('../models/OfficeDocument');
const { protect } = require('../middleware/auth');
const { fail, route, same } = require('../utils/hr/access');
const { projectsWorkedOn } = require('../utils/development/access');
const { categoryList, categoryOf, readCategory, readUpload, sendFile } = require('../utils/documents/files');
const { addVersion, startHistory } = require('../utils/documents/history');
const { saveNumbered } = require('../utils/documents/number');
const store = require('../utils/documents/store');

const router = express.Router();
router.use(protect, async (req, res, next) => {
  try {
    req.me = req.user.employee && (await Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId, status: 'active' }).select('employeeName').lean());
    next(req.me ? undefined : fail(403, 'Your login is not linked to an employee record.'));
  } catch (err) { next(err); }
}, readJson({ limit: '25mb' }));

const mine = (req) => ({ owner: req.companyOwnerId, fromEmployee: true, about: 'employee', record: req.me._id });

router.get('/', route(async (req) => {
  const [sent, given] = await Promise.all([
    OfficeDocument.find({ owner: req.companyOwnerId, 'sends.employee': req.me._id }).select('name number area sends').populate('sends.by', 'name').lean(),
    OfficeDocument.find(mine(req)).select('name category createdAt').sort('-createdAt').lean(),
  ]);
  // The name of what they sent, also when HR has worked on it since.
  const files = await DocumentVersion.find({ document: { $in: given.map((d) => d._id) }, kind: 'file', by: req.user._id }).select('document file.name').sort('number').lean();
  const nameOf = Object.fromEntries(files.map((v) => [String(v.document), v.file.name]));
  return {
    categories: categoryList('employee').filter((c) => !c.pay),
    sent: sent.flatMap((d) => d.sends.filter((s) => same(s.employee, req.me)).map((s) => ({ _id: s._id, name: d.name, file: s.name, size: s.size, message: s.message, by: s.by?.name, at: s.at, openedAt: s.openedAt }))).sort((a, b) => b.at - a.at),
    given: given.map((d) => ({ _id: d._id, name: d.name, kind: categoryOf('employee', d.category)?.[1] || 'Document', file: nameOf[d._id], at: d.createdAt })),
  };
}));

const download = (work) => async (req, res, next) => {
  try {
    const { key, name } = await work(req);
    sendFile(res, await store.get(key), name);
  } catch (err) { next(err); }
};

router.get('/sent/:id/file', download(async (req) => {
  const document = await OfficeDocument.findOne({ owner: req.companyOwnerId, sends: { $elemMatch: { _id: req.params.id, employee: req.me._id } } }).select('sends').lean();
  const send = document?.sends.find((s) => same(s, req.params.id));
  if (!send) throw fail(404, 'This document is not there any more.');
  if (!send.openedAt) await OfficeDocument.updateOne({ _id: document._id }, { $set: { 'sends.$[s].openedAt': new Date() } }, { arrayFilters: [{ 's._id': send._id }], timestamps: false });
  return send;
}));

// What they handed in themselves last, also when HR has worked on it since.
router.get('/given/:id/file', download(async (req) => {
  const document = await OfficeDocument.findOne({ _id: req.params.id, ...mine(req) }).select('_id').lean();
  const version = document && (await DocumentVersion.findOne({ document: document._id, kind: 'file', by: req.user._id }).sort('-number').lean());
  if (!version) throw fail(404, 'This document is not there any more.');
  return { key: version.key, name: version.file.name };
}));

// One file for HR, Accounts or Operations. A new CNIC takes the place of the old one, which stays in the history.
router.post('/', route(async (req) => {
  const request = req.body.request ? await DeskRequest.findOne({ _id: req.body.request, owner: req.companyOwnerId, employee: req.me._id }).select('desk').lean() : null;
  if (req.body.request && !request) throw fail(404, 'This request is not there any more.');
  const wanted = request?.desk || req.body.desk;
  const desk = { accounts: 'accounts', operations: 'general' }[wanted] || 'hr'; // the area of the document
  const category = readCategory('employee', req.body.category);
  const { data, meta } = readUpload(req.body.file);
  const label = categoryOf('employee', category)[1];
  const name = category === 'other' ? meta.name.replace(/\.[^.]+$/, '') : `${label}, ${req.me.employeeName}`;
  const old = categoryOf('employee', category)[2]?.one ? await OfficeDocument.findOne({ ...mine(req), area: desk, category, status: 'draft' }).sort('-createdAt') : null;
  const document = old || new OfficeDocument({ owner: req.companyOwnerId, area: desk, about: 'employee', record: req.me._id, recordName: req.me.employeeName, name, category, fromEmployee: true, createdBy: req.user._id });
  if (old) await startHistory(old);
  const key = await store.put(data);
  document.set({ kind: 'file', content: null, letterhead: 'none', file: { ...meta, key }, updatedBy: req.user._id, ...(old && { expiresOn: null }) });
  if (old) await document.save();
  else await saveNumbered(document);
  await addVersion(document, req.user._id, { key });
  return { _id: document._id, name: `${label}: ${meta.name}` };
}, 201));

// The files of a project that its managers opened for the team.
const teamFiles = async (req, project) => {
  if (!(await projectsWorkedOn(req.companyOwnerId, req.user.employee)).some((p) => same(p, project))) throw fail(404, 'You are not on this project.');
  return { owner: req.companyOwnerId, about: 'project', record: project, team: true, prices: { $ne: true }, pay: { $ne: true }, kind: 'file' };
};
router.get('/project/:project', route(async (req) => (await OfficeDocument.find(await teamFiles(req, req.params.project)).select('name file.name file.type file.size updatedAt').sort('-updatedAt').lean())));
router.get('/project/:project/:id/file', download(async (req) => {
  const document = await OfficeDocument.findOne({ _id: req.params.id, ...(await teamFiles(req, req.params.project)) }).select('file').lean();
  if (!document) throw fail(404, 'This file is not there any more.');
  return document.file;
}));

module.exports = router;
