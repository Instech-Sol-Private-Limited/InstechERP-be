const mongoose = require('mongoose');

const ref = (model) => ({ type: mongoose.Schema.Types.ObjectId, ref: model, default: null });
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// One version that is put live. The launch checklist in ProjectPlan is about the whole project; this is about one deployment.
const releaseSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    version: { type: String, required: [true, 'Give the release a version or a name'], trim: true, maxlength: 60 },
    kind: { type: String, enum: ['planned', 'hotfix'], default: 'planned' },
    notes: text(4000), // what changes
    rollback: text(2000), // how to go back when it goes wrong
    plannedFor: { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null },
    tasks: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ProjectTask' }],
    checks: [{ title: { type: String, required: true, trim: true, maxlength: 200 }, by: ref('User') }], // `by` = ticked
    status: { type: String, enum: ['draft', 'waiting', 'approved', 'live'], default: 'draft' },
    preparedBy: ref('User'),
    approvedBy: ref('User'),
    returnNote: text(1000),
    liveAt: { type: Date, default: null },
    liveBy: ref('User'),
    // Something broke because of it.
    problem: { what: text(1000), at: { type: Date, default: null }, fix: { type: String, enum: ['', 'rollback', 'hotfix'], default: '' }, solvedAt: { type: Date, default: null } },
  },
  { timestamps: true },
);

releaseSchema.index({ project: 1, status: 1 });
releaseSchema.index({ owner: 1, status: 1, plannedFor: 1 });

module.exports = mongoose.model('Release', releaseSchema);
