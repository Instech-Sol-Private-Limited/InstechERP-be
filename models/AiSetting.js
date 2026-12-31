const mongoose = require('mongoose');

// What the AI may be used for. The key itself is never in the database (utils/ai/key.js).
const aiSettingSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  document: { type: Boolean, default: true },
  email: { type: Boolean, default: true },
  request: { type: Boolean, default: true },
  analysis: { type: Boolean, default: true },
  weekly: { type: Boolean, default: true }, // a new analysis every Monday
  salaries: { type: Boolean, default: false }, // help in documents with a salary
  limitUSD: { type: Number, default: 10, min: [1, 'The limit is at least 1 dollar'], max: [1000, 'The limit is at most 1000 dollars'] }, // a month
  about: { type: String, trim: true, maxlength: 1000, default: '' }, // what the company does and how it writes
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

module.exports = mongoose.model('AiSetting', aiSettingSchema);
