const mongoose = require('mongoose');

const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// The AI's reading of the company at one moment. Only for full access.
const aiAnalysisSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // empty = the weekly one
  status: { type: String, enum: ['running', 'ready', 'failed'], default: 'running' },
  error: text(500),
  direction: { type: String, enum: ['', 'right', 'mixed', 'wrong', 'unclear'], default: '' },
  summary: text(3000),
  points: [{ _id: false, tone: { type: String, enum: ['good', 'watch', 'bad'] }, title: text(200), text: text(1500), figure: text(60) }],
  missing: [text(500)],
  // `figure` is the key of the figure that should move when the suggestion works, `then` what it was.
  suggestions: [{
    title: text(200), why: text(1500), step: text(500), figure: text(60), then: { type: Number, default: null },
    answer: { type: String, enum: ['', 'doing', 'done', 'no'], default: '' }, note: text(300), answeredAt: { type: Date, default: null },
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
  }],
}, { timestamps: true });

aiAnalysisSchema.index({ owner: 1, createdAt: -1 });

module.exports = mongoose.model('AiAnalysis', aiAnalysisSchema);
