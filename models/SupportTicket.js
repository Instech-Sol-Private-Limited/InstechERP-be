const mongoose = require('mongoose');

const SOURCES = ['email', 'upwork', 'fiverr', 'whatsapp', 'call', 'other'];
const KINDS = ['bug', 'question', 'change'];
const PRIORITIES = ['urgent', 'high', 'normal', 'low'];
const STATES = ['new', 'in_progress', 'waiting', 'solved', 'closed'];
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };
const day = { type: Date, default: null };

// Something a client reported after the project was delivered. Hours spent on it are ordinary time logs with this ticket.
const supportTicketSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    title: { type: String, required: [true, 'Write what the client reported'], trim: true, maxlength: 160 },
    details: { type: String, trim: true, maxlength: 3000, default: '' },
    contact: { type: String, trim: true, maxlength: 120, default: '' }, // who at the client
    source: { type: String, enum: SOURCES, default: 'email' },
    kind: { type: String, enum: KINDS, required: [true, 'Choose what it is'] },
    priority: { type: String, enum: PRIORITIES, default: 'normal' },
    assignee: user,
    status: { type: String, enum: STATES, default: 'new' },
    notes: [{ _id: false, kind: { type: String, enum: ['note', 'answer', 'solved', 'reopened'], default: 'note' }, text: { type: String, trim: true, maxlength: 2000, default: '' }, by: user, at: { type: Date, required: true } }],
    firstAnswerAt: day,
    answeredLate: { type: Boolean, default: null },
    solvedAt: day,
    solvedLate: { type: Boolean, default: null },
    reopened: { type: Number, default: 0 },
    // When the clock stood still: while we waited for the client, and between solving it and opening it again.
    stops: [{ _id: false, from: { type: Date, required: true }, to: day }],
    // When somebody was told that it is late, so they are told once.
    told: { answer: day, solve: day },
    bug: { type: mongoose.Schema.Types.ObjectId, ref: 'ProjectTask', default: null }, // the task of the bug report
    change: { type: mongoose.Schema.Types.ObjectId, ref: 'ChangeRequest', default: null },
    createdBy: user,
  },
  { timestamps: true },
);

supportTicketSchema.index({ owner: 1, status: 1 });
supportTicketSchema.index({ project: 1, status: 1 });
supportTicketSchema.index({ assignee: 1, status: 1 });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
Object.assign(module.exports, { KINDS, PRIORITIES, SOURCES, STATES });
