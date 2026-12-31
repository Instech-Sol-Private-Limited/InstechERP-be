// The company's own paper. Only HR, admins, the Operations Manager and the Super Admin upload it and write on it.
// Others see it on a final document that they can open, and nowhere else.
const express = require('express');
const Letterhead = require('../../models/Letterhead');
const OfficeDocument = require('../../models/OfficeDocument');
const { documentsFor, fail, managesPaper, pick, route } = require('../../utils/documents/access');

const router = express.Router();
const keepersOnly = (req, res, next) => (managesPaper(req.user) ? next() : next(fail(403, 'Only admins and HR can change the letterhead.')));

const MOST_FILE = 7 * 1024 * 1024;
const MOST_LOOK = 3.5 * 1024 * 1024;
const PICTURE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

router.get('/', route(async (req) => ({
  canUpload: managesPaper(req.user),
  letterheads: managesPaper(req.user) ? await Letterhead.find({ owner: req.companyOwnerId, archived: false }).populate('uploadedBy', 'name').sort('-isDefault -createdAt').lean() : [],
})));

const find = async (req, fields = '') => {
  const paper = await Letterhead.findOne({ _id: req.params.id, owner: req.companyOwnerId }).select(fields);
  if (!paper) throw fail(404, 'Letterhead not found.');
  if (!managesPaper(req.user) && !(await OfficeDocument.exists({ ...(await documentsFor(req)), status: 'final', letterhead: String(paper._id) }))) throw fail(403, 'The letterhead is for HR, admins and the Operations Manager.');
  return paper;
};

// With what the browser draws behind the text.
router.get('/:id', route((req) => find(req, '+first +next')));

router.get('/:id/file', async (req, res, next) => {
  try {
    const paper = await find(req, '+file');
    res.set({
      'Content-Type': paper.kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(paper.fileName || `letterhead.${paper.kind === 'pdf' ? 'pdf' : 'docx'}`)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    });
    res.send(paper.file);
  } catch (err) { next(err); }
});

// What it is follows from its first bytes, not from its name.
function readFile(value) {
  const file = Buffer.from(String(value || ''), 'base64');
  if (!file.length) throw fail(400, 'Choose a Word or PDF file.');
  if (file.length > MOST_FILE) throw fail(400, 'The file can be at most 7 MB.');
  if (file.subarray(0, 5).toString('latin1') === '%PDF-') return { file, kind: 'pdf' };
  if (file.subarray(0, 4).toString('latin1') === 'PK\x03\x04' && file.includes('word/')) return { file, kind: 'word' };
  throw fail(400, 'The letterhead must be a PDF or a Word file (.docx). Open an old .doc file in Word and save it as .docx.');
}
// A page of a PDF is a picture. A page of a Word file is HTML, which the browser cleans and shows closed off from the ERP.
function readLook(kind, value, needed) {
  const look = String(value || '');
  if (!look && !needed) return '';
  if (!look || look.length > MOST_LOOK) throw fail(400, 'The pictures in this letterhead are too large. Make them smaller and try again.');
  if (kind === 'pdf' && !PICTURE.test(look)) throw fail(400, 'This page could not be read.');
  return look;
}
const readMargins = (paper) => {
  const { top, right, bottom, left } = paper.margins;
  if (paper.height - top - bottom < 60 || paper.width - left - right < 60) throw fail(400, 'These margins leave no room for text.');
};
const makeDefault = async (paper) => {
  await Letterhead.updateMany({ owner: paper.owner, _id: { $ne: paper._id } }, { $set: { isDefault: false } });
};

router.post('/', keepersOnly, route(async (req) => {
  const { file, kind } = readFile(req.body.file);
  const first = !(await Letterhead.exists({ owner: req.companyOwnerId, archived: false }));
  const paper = new Letterhead({
    ...pick(req.body, ['name', 'fileName', 'width', 'height', 'margins']), owner: req.companyOwnerId, uploadedBy: req.user._id, kind, file,
    first: readLook(kind, req.body.first, true), next: readLook(kind, req.body.next, false), isDefault: first || req.body.isDefault === true,
  });
  await paper.validate();
  readMargins(paper);
  await paper.save();
  if (paper.isDefault) await makeDefault(paper);
  return { _id: paper._id };
}, 201));

router.patch('/:id', keepersOnly, route(async (req) => {
  const paper = await find(req);
  if (paper.archived) throw fail(409, 'This letterhead was removed.');
  paper.set(pick(req.body, ['name', 'margins']));
  if (req.body.isDefault === true) paper.isDefault = true;
  await paper.validate(['name', 'margins']);
  readMargins(paper);
  await paper.save({ validateModifiedOnly: true });
  if (paper.isDefault) await makeDefault(paper);
}));

// Documents that were written on it keep it.
router.delete('/:id', keepersOnly, route(async (req) => {
  await Letterhead.updateOne({ _id: (await find(req))._id }, { $set: { archived: true, isDefault: false } });
}));

module.exports = router;
