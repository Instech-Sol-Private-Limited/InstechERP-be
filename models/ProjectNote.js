const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };
const SIDES = ['bd', 'bd_manager', 'project_manager'];
const text = { type: String, trim: true, maxlength: 2000, required: [true, 'Write what it is about'] };

// A note or a request between BD, the BD Manager and the project manager. A note is only read; the others stay open
// until somebody finishes them. `waiting` says who has to act: the side it was sent `to`, or the one it came `from`.
const projectNoteSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    kind: { type: String, enum: ['note', 'request', 'client', 'blocker'], required: true },
    from: { type: String, enum: SIDES, required: true },
    to: { type: String, enum: SIDES, required: [true, 'Choose who it is for'] },
    person: user, // which BD, when it is for one
    by: { ...user, required: true },
    text,
    due: day,
    milestone: { type: mongoose.Schema.Types.ObjectId, default: null }, // what a blocker holds up
    material: { type: mongoose.Schema.Types.ObjectId, default: null }, // its line in "needed from the client"
    replies: [{ _id: false, by: user, day, text }],
    status: { type: String, enum: ['open', 'done', 'read'], required: true },
    waiting: { type: String, enum: ['to', 'from'], default: 'to' },
    doneOn: day,
    doneBy: user,
  },
  { timestamps: true },
);

projectNoteSchema.index({ owner: 1, status: 1, createdAt: -1 });
projectNoteSchema.index({ project: 1, createdAt: -1 });

module.exports = mongoose.model('ProjectNote', projectNoteSchema);
