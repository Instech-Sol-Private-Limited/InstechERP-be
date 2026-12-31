// What people upload: which kinds of files are taken, and what they can be called.
const { fail } = require('../hr/access');

const MOST = 15 * 1024 * 1024;
const starts = (...signs) => (data) => signs.some((s) => data.subarray(0, s.length).toString('latin1') === s);
const office = starts('PK\x03\x04');
const oldOffice = starts('\xD0\xCF\x11\xE0');
// Known by its first bytes as well as its name, so a program cannot be passed off as a document.
const TYPES = {
  pdf: starts('%PDF-'), docx: office, xlsx: office, pptx: office, odt: office, zip: office, doc: oldOffice, xls: oldOffice, ppt: oldOffice,
  png: starts('\x89PNG'), jpg: starts('\xFF\xD8\xFF'), jpeg: starts('\xFF\xD8\xFF'), webp: (d) => starts('RIFF')(d) && d.subarray(8, 12).toString('latin1') === 'WEBP',
  txt: (d) => !d.subarray(0, 8000).includes(0), csv: (d) => !d.subarray(0, 8000).includes(0),
};

function readUpload(value) {
  const name = String(value?.name || '').replace(/[\\/\0-\x1f]+/g, ' ').trim().slice(-140);
  const type = (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  const data = Buffer.from(String(value?.data || ''), 'base64');
  if (!name || !data.length) throw fail(400, 'Choose a file.');
  if (data.length > MOST) throw fail(413, 'A file can be at most 15 MB. Share a link for anything larger.');
  if (!Object.hasOwn(TYPES, type)) throw fail(400, 'This kind of file cannot be uploaded. Use PDF, Word, Excel, PowerPoint, a picture, text or zip.');
  if (!TYPES[type](data)) throw fail(400, `This is not a real ${type.toUpperCase()} file. Save it again and try once more.`);
  return { data, meta: { name, type, size: data.length } };
}

// Always a download. The browser of the ERP decides itself what it can show.
function sendFile(res, data, name) {
  res.set({
    'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name.toWellFormed?.() ?? name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
  });
  res.send(data);
}

// [key, name, options]. `needed`: every employee has to have it. `one`: a new file replaces the one before, which stays in the history.
// `pay` and `prices` are ticked from the start.
const CATEGORIES = {
  employee: [
    ['cnic', 'CNIC copy', { needed: true, one: true }], ['education', 'Education certificates', { needed: true }], ['contract', 'Signed contract', { needed: true, pay: true }], ['photo', 'Photo', { needed: true, one: true }],
    ['cv', 'CV', { one: true }], ['experience', 'Letters from earlier employers'], ['bank', 'Proof of bank account', { one: true }], ['tax', 'Tax papers'], ['medical', 'Medical papers'], ['other', 'Something else'],
  ],
  project: [
    ['requirements', 'Requirements'], ['contract', 'Contract', { prices: true }], ['proposal', 'Proposal', { prices: true }], ['design', 'Design'], ['client', 'From the client'], ['report', 'Report or minutes'], ['handover', 'Handover'], ['invoice', 'Invoice or quotation', { prices: true }], ['other', 'Something else'],
  ],
  none: [['other', 'Something else']],
};
const categoryOf = (about, key) => (CATEGORIES[about] || CATEGORIES.none).find(([k]) => k === key);
const readCategory = (about, key) => {
  const found = categoryOf(about, key || 'other');
  if (!found) throw fail(400, 'Choose what kind of document it is.');
  return found[0];
};
const categoryList = (about) => CATEGORIES[about].map(([key, label, o = {}]) => ({ key, label, needed: !!o.needed, pay: !!o.pay, prices: !!o.prices }));
const NEEDED = CATEGORIES.employee.filter(([, , o]) => o?.needed).map(([key]) => key);

module.exports = { CATEGORIES, NEEDED, categoryList, categoryOf, readCategory, readUpload, sendFile };
