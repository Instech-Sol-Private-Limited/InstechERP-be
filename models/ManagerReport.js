const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };
// Reports go up to the people who run the company. Requests and notes go to another department.
const UP = ['operations_manager', 'superadmin'];
const ACROSS = ['hr', 'accountant', 'project_manager', 'bd_manager'];
const KINDS = { up: ['problem', 'decision', 'update'], across: ['request', 'note'] };
const READ_ONLY = ['update', 'note'];

// Something a manager reports, or asks another manager. Between BD and project managers about one project it is a ProjectNote.
const managerReportSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    by: { ...user, required: true },
    byRole: { type: String, required: true }, // what they were when they wrote it
    to: { type: String, enum: [...UP, ...ACROSS], required: [true, 'Choose who it is for'] },
    person: user, // one project manager, when it is not for all of them
    kind: { type: String, enum: [...KINDS.up, ...KINDS.across], required: [true, 'Choose what it is'] },
    title: { type: String, trim: true, maxlength: 120, required: [true, 'Give it a title'] },
    text: { type: String, trim: true, maxlength: 4000, default: '' },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    due: day,
    figures: [{ _id: false, label: String, value: Number, late: Boolean }], // as they were when it was sent
    decision: { type: String, enum: [null, 'yes', 'no'], default: null },
    replies: [{ _id: false, by: user, text: { type: String, trim: true, maxlength: 2000, default: '' }, decision: { type: String, enum: [null, 'yes', 'no'], default: null }, at: { type: Date, default: Date.now } }],
    tasks: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }], // what was given to somebody because of it
    status: { type: String, enum: ['open', 'done', 'read'], required: true },
    waiting: { type: String, enum: ['to', 'from'], default: 'to' }, // who has to act
    doneBy: user,
    doneAt: { type: Date, default: null },
  },
  { timestamps: true },
);

managerReportSchema.index({ owner: 1, status: 1, createdAt: -1 });
managerReportSchema.index({ by: 1, createdAt: -1 });

module.exports = mongoose.model('ManagerReport', managerReportSchema);
Object.assign(module.exports, { UP, ACROSS, KINDS, READ_ONLY });
