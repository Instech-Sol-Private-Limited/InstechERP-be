const mongoose = require('mongoose');

const mm = (fallback) => ({ type: Number, min: 0, max: 200, default: fallback });

// The company's own paper, uploaded as Word or PDF. `first` and `next` are what the browser draws behind the text:
// a picture for a PDF, the header and footer for a Word file. The original stays, because Word files are written into it.
const letterheadSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Give the letterhead a name'], trim: true, maxlength: 80 },
    kind: { type: String, enum: ['word', 'pdf'], required: true },
    fileName: { type: String, trim: true, maxlength: 120, default: '' },
    file: { type: Buffer, required: true, select: false },
    first: { type: String, required: true, select: false },
    next: { type: String, default: '', select: false }, // empty = the same as the first page
    width: { type: Number, min: 80, max: 450, default: 210 }, // mm
    height: { type: Number, min: 80, max: 450, default: 297 },
    margins: { top: mm(45), right: mm(20), bottom: mm(30), left: mm(20) },
    isDefault: { type: Boolean, default: false },
    archived: { type: Boolean, default: false }, // final documents still need it
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

letterheadSchema.index({ owner: 1, archived: 1 });

module.exports = mongoose.model('Letterhead', letterheadSchema);
