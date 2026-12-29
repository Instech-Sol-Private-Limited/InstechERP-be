const mongoose = require('mongoose');

const KINDS = ['decision', 'how_to', 'integration', 'problem', 'other'];

// Knowledge about the code of a project, written down for whoever works on it next.
const techNoteSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    kind: { type: String, enum: KINDS, default: 'how_to' },
    title: { type: String, required: [true, 'Give the note a title'], trim: true, maxlength: 160 },
    body: { type: String, required: [true, 'Write the note'], trim: true, maxlength: 10000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

techNoteSchema.index({ project: 1, updatedAt: -1 });

module.exports = mongoose.model('TechNote', techNoteSchema);
module.exports.KINDS = KINDS;
