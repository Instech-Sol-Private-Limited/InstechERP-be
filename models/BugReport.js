const mongoose = require('mongoose');

const SEVERITIES = ['critical', 'major', 'minor', 'trivial'];
const FOUND_BY = ['testing', 'team', 'client', 'live'];
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// What is known about a bug. The work on it is a ProjectTask of kind "bug": that holds who fixes it, by when, and how far it is.
const bugReportSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'ProjectTask', required: true, unique: true },
    severity: { type: String, enum: SEVERITIES, required: [true, 'Choose how bad it is'] },
    steps: text(3000),
    expected: text(1000),
    actual: text(1000),
    where: text(300), // browser, device, address
    foundBy: { type: String, enum: FOUND_BY, default: 'team' },
    cause: text(1000), // written by whoever fixed it
    reportedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    retests: [{ _id: false, ok: { type: Boolean, required: true }, note: text(1000), by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, required: true } }],
  },
  { timestamps: true },
);

bugReportSchema.index({ project: 1 });

module.exports = mongoose.model('BugReport', bugReportSchema);
Object.assign(module.exports, { SEVERITIES, FOUND_BY });
