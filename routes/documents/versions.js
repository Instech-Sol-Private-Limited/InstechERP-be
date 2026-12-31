// The history of a document: every version can be read, downloaded and brought back.
const express = require('express');
const DocumentVersion = require('../../models/DocumentVersion');
const { fail, findDocument: find, managesPaper, mayChange, route } = require('../../utils/documents/access');
const { sendFile } = require('../../utils/documents/files');
const { addVersion, packed, startHistory } = require('../../utils/documents/history');
const store = require('../../utils/documents/store');

const router = express.Router({ mergeParams: true });

const download = (work) => async (req, res, next) => {
  try {
    const { key, name } = await work(req);
    sendFile(res, await store.get(key), name);
  } catch (err) { next(err); }
};

// The file as it is now, or the Word file whose header and footer the text is written into.
router.get('/file', download(async (req) => {
  const { file } = await find(req);
  if (!file) throw fail(404, 'This document is written in the ERP, so there is no file.');
  return file;
}));
router.get('/paper/file', download(async (req) => {
  const { own } = await find(req);
  if (!own) throw fail(404, 'This document has no paper of its own.');
  return { key: own.key, name: 'paper.docx' };
}));

router.get('/versions', route(async (req) => {
  const document = await find(req);
  const versions = await DocumentVersion.find({ document: document._id }).select('-key').populate('by', 'name').sort('-number').lean();
  return { canRestore: mayChange(req.user, document) && document.status === 'draft', versions };
}));

const version = async (document, number) => {
  const found = /^\d{1,6}$/.test(number) && (await DocumentVersion.findOne({ document: document._id, number }).lean());
  if (!found) throw fail(404, 'This version is not there any more.');
  return found;
};
router.get('/versions/:number', route(async (req) => {
  const { key, kind, ...found } = await version(await find(req), req.params.number);
  if (kind === 'file') throw fail(400, 'This version is a file.');
  return { ...found, kind, letterhead: found.letterhead === 'own' || managesPaper(req.user) ? found.letterhead : 'none', content: (await store.getJson(key)).content };
}));
router.get('/versions/:number/file', download(async (req) => {
  const { key, file } = await version(await find(req), req.params.number);
  if (!file) throw fail(400, 'This version was written in the ERP.');
  return { key, name: file.name };
}));

// Makes a new version with what the old one said, so nothing is lost by going back.
router.post('/versions/:number/restore', route(async (req) => {
  const document = await find(req, true);
  if (document.status === 'final') throw fail(409, 'This document is final. Open it for changes first.');
  await startHistory(document);
  const old = await version(document, req.params.number);
  if (old.kind === 'file') {
    const key = await store.put(await store.get(old.key));
    document.set({ kind: 'file', content: null, letterhead: 'none', file: { ...old.file, key } });
  } else document.set({ kind: 'written', file: null, content: (await store.getJson(old.key)).content, letterhead: old.letterhead === 'own' && document.own ? 'own' : managesPaper(req.user) && old.letterhead !== 'own' ? old.letterhead : 'none' });
  document.updatedBy = req.user._id;
  await document.save();
  await addVersion(document, req.user._id, { key: document.kind === 'file' ? document.file.key : await packed(document), note: `Back to version ${old.number}` });
}));

module.exports = router;
