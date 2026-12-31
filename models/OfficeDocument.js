const mongoose = require('mongoose');
const { AREA_KEYS } = require('../utils/documents/areas');

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// A letter, contract or form that somebody wrote. The details of the record were filled in when it was made,
// so it still says the same when the record changes later.
const officeDocumentSchema = new mongoose.Schema(
  {
    owner: { ...user, required: true },
    number: { type: String, required: true }, // such as HR-2026-0004
    name: { type: String, required: [true, 'Give the document a name'], trim: true, maxlength: 140 },
    area: { type: String, enum: AREA_KEYS, required: true },
    template: { type: String, default: '' },
    templateName: { type: String, default: '' },
    about: { type: String, default: 'none' },
    record: { type: mongoose.Schema.Types.ObjectId, default: null },
    recordName: { type: String, default: '' },
    letterhead: { type: String, default: 'default' },
    pay: { type: Boolean, default: false },
    status: { type: String, enum: ['draft', 'final'], default: 'draft' },
    content: { type: mongoose.Schema.Types.Mixed, required: true },
    createdBy: user,
    updatedBy: user,
    finalBy: user,
    finalAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);

officeDocumentSchema.index({ owner: 1, updatedAt: -1 });
officeDocumentSchema.index({ owner: 1, number: 1 }, { unique: true });
officeDocumentSchema.index({ owner: 1, record: 1 });

module.exports = mongoose.model('OfficeDocument', officeDocumentSchema);
