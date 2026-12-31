const mongoose = require('mongoose');

const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'];

// What the AI may be used for. The key itself is never in the database (utils/ai/key.js).
const aiSettingSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  ask: { type: Boolean, default: true }, // questions about any page
  text: { type: Boolean, default: true }, // the longer texts in any form
  fill: { type: Boolean, default: true }, // fill in a form from a pasted text
  document: { type: Boolean, default: true },
  email: { type: Boolean, default: true },
  request: { type: Boolean, default: true },
  analysis: { type: Boolean, default: true },
  weekly: { type: Boolean, default: true }, // a new analysis every Monday
  salaries: { type: Boolean, default: false }, // may salaries go along: documents, pages and lists
  limitUSD: { type: Number, default: 10, min: [1, 'The limit is at least 1 dollar'], max: [1000, 'The limit is at most 1000 dollars'] }, // a month
  perHour: { type: Number, default: 40, min: [5, 'Allow at least 5 questions an hour'], max: [500, 'Allow at most 500 questions an hour'] }, // for one person
  blocked: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], // people who cannot use it
  // Empty = the standard one (utils/ai/ask.js).
  quick: { type: String, enum: ['', ...MODELS], default: '' },
  deep: { type: String, enum: ['', ...MODELS], default: '' },
  about: { type: String, trim: true, maxlength: 1000, default: '' }, // what the company does and how it writes
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

module.exports = mongoose.model('AiSetting', aiSettingSchema);
