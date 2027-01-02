const mongoose = require('mongoose');

// Something to do, or to say yes or no to. Any one of the assignees can finish it.
const taskSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['task', 'approval'], default: 'task' },
    title: { type: String, required: true, maxlength: 200 },
    details: { type: String, default: '', maxlength: 2000 },
    assignees: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    dueDate: { type: String, default: '' }, // YYYY-MM-DD
    status: { type: String, enum: ['open', 'done', 'approved', 'rejected', 'cancelled'], default: 'open' },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    closedAt: { type: Date, default: null },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null }, // who it is about
    links: { type: mongoose.Schema.Types.Mixed, default: null }, // see automation/links.js
    from: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // who handed it out by hand
    automationName: { type: String, default: '' },
    run: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationRun', default: null },
  },
  { timestamps: true }
);

taskSchema.index({ assignees: 1, status: 1, dueDate: 1 });
taskSchema.index({ owner: 1, status: 1, dueDate: 1 });
taskSchema.index({ run: 1 });

module.exports = mongoose.model('Task', taskSchema);
