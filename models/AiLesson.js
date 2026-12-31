const mongoose = require('mongoose');

// Something the AI learned, in plain words, so that people can read it, switch it off or delete it.
const aiLessonSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // empty = for everybody
  feature: { type: String, enum: ['', 'ask', 'text', 'document', 'email', 'request', 'analysis'], default: '' }, // empty = everywhere
  key: { type: String, default: '' }, // a key of WHY; empty when somebody wrote it themselves
  text: { type: String, required: [true, 'Write what it should remember'], trim: true, maxlength: [300, 'Keep it under 300 characters'] },
  from: { type: String, enum: ['told', 'feedback', 'edits', 'colleagues'], required: true },
  status: { type: String, enum: ['on', 'off', 'suggested'], default: 'on' },
}, { timestamps: true });

aiLessonSchema.index({ owner: 1, user: 1, status: 1 });

module.exports = mongoose.model('AiLesson', aiLessonSchema);
