const mongoose = require('mongoose');
const { AREA_KEYS } = require('../utils/documents/areas');

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

const fileSchema = new mongoose.Schema({ key: String, name: String, type: { type: String }, size: Number }, { _id: false });
const ownSchema = new mongoose.Schema({ look: String, key: String, width: Number, height: Number, margins: { top: Number, right: Number, bottom: Number, left: Number } }, { _id: false });

// A document about an employee, a project or anything else: written in the editor, or uploaded as a file. A file that is
// edited in the ERP becomes a written one; the file itself stays in its history (models/DocumentVersion.js).
// The details of the record were filled in when it was made, so it still says the same when the record changes later.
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
    category: { type: String, default: '' }, // a key of utils/documents/files.js
    expiresOn: { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null },
    letterhead: { type: String, default: 'default' }, // 'default', 'none', 'own' (the uploaded Word file itself) or the id of one
    pay: { type: Boolean, default: false },
    prices: { type: Boolean, default: false }, // hidden from those who may not see what clients pay
    onProject: { type: Boolean, default: false }, // everybody who runs or follows the project can open and change it
    team: { type: Boolean, default: false }, // the developers on the project can open it too
    fromEmployee: { type: Boolean, default: false }, // handed in by the employee it is about
    status: { type: String, enum: ['draft', 'final'], default: 'draft' },
    kind: { type: String, enum: ['written', 'file'], default: 'written' },
    content: { type: mongoose.Schema.Types.Mixed, default: null }, // only of a written one
    file: { type: fileSchema, default: null }, // only of a file
    // The header and footer of an uploaded Word file that is edited here, so that they stay.
    own: { type: ownSchema, default: null },
    version: { type: Number, default: 0 },
    request: { type: mongoose.Schema.Types.ObjectId, ref: 'DeskRequest', default: null }, // the question of an employee that it answers
    // What employees were given. It is a copy, so it stays the same when the document changes.
    sends: [{ employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }, key: String, name: String, size: Number, message: String, by: user, at: Date, emailed: Boolean, openedAt: Date }],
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
officeDocumentSchema.index({ 'sends.employee': 1 });

module.exports = mongoose.model('OfficeDocument', officeDocumentSchema);
