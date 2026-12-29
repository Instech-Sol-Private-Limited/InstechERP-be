const mongoose = require('mongoose');

const text = { type: String, trim: true, maxlength: 4000, default: '' };

// A status report as it went to the client.
const projectUpdateSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    health: { type: String, enum: ['on_track', 'at_risk', 'blocked', 'needs_attention'], required: true },
    summary: { ...text, required: [true, 'Write a line on how it is going'] },
    done: text,
    next: text,
    needed: text, // from the client
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

projectUpdateSchema.index({ project: 1, day: -1 });
projectUpdateSchema.index({ owner: 1, day: 1 });

module.exports = mongoose.model('ProjectUpdate', projectUpdateSchema);
