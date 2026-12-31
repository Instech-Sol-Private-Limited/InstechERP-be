const mongoose = require('mongoose');

const { WORK } = require('../utils/projects/work');

const KINDS = ['task', 'bug', 'change'];
const STATUSES = ['todo', 'in_progress', 'review', 'done'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };

// A piece of work on a project. (models/Task.js is the to-do list that automations fill.)
// A developer hands it in for a check; only the project's manager can call it done.
const projectTaskSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    title: { type: String, required: [true, 'Give the task a title'], trim: true, maxlength: 160 },
    details: { type: String, trim: true, maxlength: 6000, default: '' },
    kind: { type: String, enum: KINDS, default: 'task' },
    work: { type: String, enum: [null, ...WORK], default: null }, // what kind of work it is, to find who can do it
    milestone: { type: mongoose.Schema.Types.ObjectId, default: null }, // in the ProjectPlan
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    priority: { type: String, enum: PRIORITIES, default: 'medium' },
    sprint: { type: mongoose.Schema.Types.ObjectId, ref: 'Sprint', default: null },
    rank: { type: Number, default: null }, // its place on the scrum board (utils/projects/order.js)
    estimateHours: { type: Number, min: 0, max: 1000, default: null },
    due: day,
    status: { type: String, enum: STATUSES, default: 'todo' },
    blocked: { type: String, trim: true, maxlength: 500, default: '' }, // what it is waiting for
    link: { type: String, trim: true, maxlength: 500, default: '' }, // where the work can be seen
    returned: { type: Number, default: 0 }, // how often a check sent it back
    checkNote: { type: String, trim: true, maxlength: 1000, default: '' },
    startedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    doneAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

// Keeps the dates in step with the status. They are what the KPIs are worked out from.
projectTaskSchema.pre('save', function (next) {
  if (this.isModified('status')) {
    const now = new Date();
    if (this.status !== 'todo' && !this.startedAt) this.startedAt = now;
    if (this.status === 'review') this.submittedAt = now;
    if (this.status === 'done') {
      this.submittedAt ||= now;
      this.doneAt = now;
      this.blocked = '';
    } else this.doneAt = null;
  }
  next();
});

projectTaskSchema.index({ project: 1, status: 1 });
projectTaskSchema.index({ owner: 1, status: 1, due: 1 });
projectTaskSchema.index({ assignee: 1, status: 1 });
projectTaskSchema.index({ sprint: 1 });

module.exports = mongoose.model('ProjectTask', projectTaskSchema);
Object.assign(module.exports, { KINDS, STATUSES, PRIORITIES });
