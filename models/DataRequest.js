const mongoose = require('mongoose');

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// Somebody wants to take a list out of the ERP, or bring one in. Nothing leaves or changes until the Operations Manager
// or the Super Admin says yes. Their own exports and imports are listed here too, so it is always clear who had what.
// waiting > approved (an export can be downloaded for a few days) or done (an import was saved) or rejected or cancelled.
const dataRequestSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['export', 'import'], required: true },
    list: { type: String, required: true }, // a key of utils/data/sets, or 'page' for the figures of one page
    label: { type: String, required: true, trim: true, maxlength: 120 },
    note: { type: String, trim: true, maxlength: 500, default: '' }, // what it is for
    from: { type: String, default: '' }, // only records of these days
    to: { type: String, default: '' },
    by: { ...user, required: true },
    count: { type: Number, default: 0 }, // rows
    fileName: { type: String, trim: true, maxlength: 200, default: '' },
    // The rows of an import, or the figures of a page, packed. Thrown away once they are no longer needed.
    content: { type: Buffer, default: null, select: false },
    status: { type: String, enum: ['waiting', 'saving', 'approved', 'done', 'rejected', 'cancelled'], default: 'waiting' },
    answeredBy: user,
    answeredAt: { type: Date, default: null },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    until: { type: Date, default: null }, // the last moment to download it
    downloads: { type: Number, default: 0 },
    lastDownloadAt: { type: Date, default: null },
    result: { added: Number, changed: Number, skipped: Number, problems: [{ _id: false, row: Number, name: String, text: String }] },
  },
  { timestamps: true },
);

dataRequestSchema.index({ owner: 1, status: 1, createdAt: -1 });
dataRequestSchema.index({ by: 1, createdAt: -1 });

module.exports = mongoose.model('DataRequest', dataRequestSchema);
