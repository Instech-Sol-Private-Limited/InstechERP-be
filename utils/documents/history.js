// The history of a document. Whoever works on it makes one version per sitting, not one for every letter they type.
const DocumentVersion = require('../../models/DocumentVersion');
const OfficeDocument = require('../../models/OfficeDocument');
const { same } = require('../hr/access');
const store = require('./store');

const PAUSE = 15 * 60 * 1000;
const SITTING = 2 * 60 * 60 * 1000;

const packed = (document) => store.putJson({ content: document.content });

async function addVersion(document, by, { key, note = '' }) {
  for (let tries = 0; ; tries += 1) {
    const last = await DocumentVersion.findOne({ document: document._id }).sort('-number').select('number').lean();
    const { name, type, size } = document.file || {};
    try {
      const version = await DocumentVersion.create({ owner: document.owner, document: document._id, number: (last?.number || 0) + 1, kind: document.kind, key, file: document.kind === 'file' ? { name, type, size } : null, letterhead: document.letterhead, note, by });
      await document.constructor.updateOne({ _id: document._id }, { $set: { version: version.number } }, { timestamps: false });
      document.version = version.number;
      return version;
    } catch (err) {
      if (err.code !== 11000 || tries > 4) throw err;
    }
  }
}

// After every save of a written document. The same person who goes on writing goes on in the same version.
async function keepWriting(document, by, key) {
  const last = await DocumentVersion.findOne({ document: document._id }).sort('-number').lean();
  const now = Date.now();
  if (last && last.kind === 'written' && !last.note && same(last.by, by) && now - last.updatedAt < PAUSE && now - last.createdAt < SITTING) {
    const kept = await DocumentVersion.findOneAndUpdate({ _id: last._id, key: last.key }, { $set: { key, letterhead: document.letterhead } });
    if (kept) {
      await store.remove(last.key);
      return;
    }
  }
  await addVersion(document, by, { key });
}

// Documents from before there was a history start with how they were.
async function startHistory(document) {
  if (document.version || document.kind !== 'written') return;
  const version = await addVersion(document, document.updatedBy || document.createdBy, { key: await packed(document), note: 'Before the history started' });
  await DocumentVersion.updateOne({ _id: version._id }, { $set: { createdAt: document.updatedAt, updatedAt: document.updatedAt } }, { timestamps: false, overwriteImmutable: true });
}

async function removeDocument(document) {
  const keys = await DocumentVersion.find({ document: document._id }).distinct('key');
  await document.constructor.deleteOne({ _id: document._id });
  await DocumentVersion.deleteMany({ document: document._id });
  await store.remove([...new Set([...keys, document.file?.key, document.own?.look, document.own?.key, ...document.sends.map((s) => s.key)])]);
}

// When an employee or a project is deleted, the files that were uploaded for it go too. What was written about it stays.
async function forgetRecord(owner, record) {
  const documents = await OfficeDocument.find({ owner, record, category: { $ne: '' } }).select('file own sends');
  for (const d of documents) await removeDocument(d); // eslint-disable-line no-await-in-loop
}

module.exports = { addVersion, forgetRecord, keepWriting, packed, removeDocument, startHistory };
