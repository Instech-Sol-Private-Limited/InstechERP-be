const mongoose = require('mongoose');

const CATEGORIES = ['conduct', 'leave', 'work', 'security', 'pay', 'hiring', 'performance', 'exit', 'safety', 'other'];

// Everything employees see, so all of it goes through approval together.
const content = {
  title: { type: String, required: [true, 'Give the policy a title'], trim: true, maxlength: 120 },
  category: { type: String, enum: CATEGORIES, default: 'other' },
  summary: { type: String, trim: true, maxlength: 300, default: '' },
  body: { type: String, trim: true, maxlength: 30000, default: '' },
  departments: [{ type: String, trim: true, maxlength: 80 }], // empty = everyone
  mustConfirm: { type: Boolean, default: true },
  confirmWithinDays: { type: Number, min: 1, max: 90, default: 7 },
  reviewEveryMonths: { type: Number, min: 1, max: 60, default: 12 },
  changeNote: { type: String, trim: true, maxlength: 300, default: '' },
};
const contentSchema = new mongoose.Schema(content, { _id: false });
const versionSchema = new mongoose.Schema(
  {
    ...content,
    version: { type: Number, required: true },
    publishedAt: { type: Date, required: true },
    publishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // The text as it was written, with its {{rules}}, and what they said on that day (utils/hr/policyFacts.js).
    source: { type: new mongoose.Schema({ title: String, summary: String, body: String }, { _id: false }), default: undefined },
    facts: { type: [{ _id: false, key: String, label: String, value: String }], default: undefined },
  },
  { _id: false },
);

// Employees read `current`. HR works on `draft`, which replaces it once it is approved.
const policySchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    draft: { type: contentSchema, default: null },
    draftStatus: { type: String, enum: ['none', 'draft', 'waiting'], default: 'draft' },
    draftBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    sentBack: { type: String, trim: true, maxlength: 500, default: '' }, // why it was not approved
    current: { type: versionSchema, default: null },
    history: [versionSchema],
    nextReview: { type: String, default: null }, // YYYY-MM-DD
    archived: { type: Boolean, default: false },
  },
  { timestamps: true },
);

policySchema.index({ owner: 1, archived: 1 });

module.exports = mongoose.model('Policy', policySchema);
module.exports.CATEGORIES = CATEGORIES;
module.exports.CONTENT_FIELDS = Object.keys(content);
