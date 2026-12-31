const mongoose = require('mongoose');

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// One step in the history of a document. What it said, or the file itself, is in the folder for files (utils/documents/store.js).
// The newest version is always the document as it is now.
const documentVersionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    document: { type: mongoose.Schema.Types.ObjectId, ref: 'OfficeDocument', required: true },
    number: { type: Number, required: true },
    kind: { type: String, enum: ['written', 'file'], required: true },
    key: { type: String, required: true },
    file: { type: new mongoose.Schema({ name: String, type: { type: String }, size: Number }, { _id: false }), default: null }, // of an uploaded file
    letterhead: { type: String, default: 'none' },
    note: { type: String, default: '', maxlength: 200 },
    by: user,
  },
  { timestamps: true },
);

documentVersionSchema.index({ document: 1, number: 1 }, { unique: true });

module.exports = mongoose.model('DocumentVersion', documentVersionSchema);
