const mongoose = require('mongoose');

// One time the AI was asked for something: what it cost and what became of it. The texts themselves are never kept.
const aiUseSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // empty when the ERP asked by itself
  feature: { type: String, enum: ['ask', 'text', 'fill', 'document', 'email', 'request', 'analysis'], required: true },
  action: { type: String, required: true },
  model: { type: String, required: true },
  page: { type: String, default: '' }, // the address it was asked from
  tokensIn: { type: Number, default: 0 },
  tokensOut: { type: Number, default: 0 },
  costUSD: { type: Number, default: 0 },
  good: { type: Boolean, default: null },
  why: { type: String, default: '' }, // a key of WHY in utils/ai/learning.js
  used: { type: Boolean, default: false },
  kept: { type: Number, min: 0, max: 100, default: null }, // % of its words that were still there when the text was sent or saved
  length: { type: Number, min: 0, max: 1000, default: null }, // length of the final text, in % of the draft
}, { timestamps: true });

aiUseSchema.index({ owner: 1, createdAt: -1 });
aiUseSchema.index({ user: 1, feature: 1, createdAt: -1 });

module.exports = mongoose.model('AiUse', aiUseSchema);
