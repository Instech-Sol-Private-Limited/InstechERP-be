const mongoose = require('mongoose');

// One time an automation ran. It keeps its own copy of the steps, so editing the automation does not change it.
const automationRunSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    automation: { type: mongoose.Schema.Types.ObjectId, ref: 'Automation', required: true },
    automationName: { type: String, required: true },
    event: { type: mongoose.Schema.Types.Mixed, required: true }, // { type, actor, employee, record, data, people }
    steps: { type: [mongoose.Schema.Types.Mixed], default: [] },
    cursor: { type: Number, default: 0 }, // the next step
    status: { type: String, enum: ['queued', 'running', 'waiting', 'done', 'stopped', 'failed'], default: 'queued' },
    resumeAt: { type: Date, default: null },
    waitingTask: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    log: [{ _id: false, step: Number, action: String, status: String, message: String, at: { type: Date, default: Date.now } }],
    depth: { type: Number, default: 0 }, // how many automations led to this one
    mailed: { type: [Number], default: [] }, // steps whose email was handed to the mail server, so none goes out twice
    lockedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    dedupeKey: { type: String },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

automationRunSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
automationRunSchema.index({ owner: 1, automation: 1, createdAt: -1 });
automationRunSchema.index({ status: 1, resumeAt: 1 });
automationRunSchema.index({ waitingTask: 1 });

module.exports = mongoose.model('AutomationRun', automationRunSchema);
