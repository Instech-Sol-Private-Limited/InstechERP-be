const mongoose = require('mongoose');
const { ASSIGNEES, KINDS } = require('../utils/hr/journeySteps');

const EXIT_REASONS = ['resigned', 'terminated', 'contract_ended', 'redundant', 'retired', 'other'];
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// One person joining or leaving the company.
const journeySchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: KINDS, required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    date: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] }, // joining date or last working day
    status: { type: String, enum: ['active', 'completed', 'cancelled'], default: 'active' },
    steps: [
      {
        title: { type: String, required: [true, 'The step needs a title'], trim: true, maxlength: 200 },
        assignee: { type: String, enum: ASSIGNEES, required: true },
        due: { type: String, required: true },
        doneAt: { type: Date, default: null },
        doneBy: user,
        bySystem: { type: Boolean, default: false }, // ticked by itself (utils/hr/selfTicking.js)
        byHand: { type: Boolean, default: false }, // somebody unticked it, so it is left alone
        note: { type: String, trim: true, maxlength: 500, default: '' },
      },
    ],
    exit: {
      reason: { type: String, enum: [...EXIT_REASONS, null], default: null },
      noticeDate: { type: String, default: '' },
      details: { type: String, trim: true, maxlength: 1000, default: '' },
      // The exit interview is confidential to HR and the people with full access.
      interview: {
        at: { type: Date, default: null },
        by: user,
        mainReason: { type: String, trim: true, maxlength: 300, default: '' },
        liked: { type: String, trim: true, maxlength: 2000, default: '' },
        improve: { type: String, trim: true, maxlength: 2000, default: '' },
        wouldReturn: { type: String, enum: ['', 'yes', 'maybe', 'no'], default: '' },
      },
      rehire: { type: String, enum: ['', 'yes', 'no'], default: '' },
    },
    leftAt: { type: Date, default: null }, // offboarding: marked as left and logins closed
    startedBy: user,
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

journeySchema.index({ owner: 1, kind: 1, status: 1 });
// Nobody has two open lists of the same kind.
journeySchema.index({ employee: 1, kind: 1 }, { unique: true, partialFilterExpression: { status: 'active' } });

module.exports = mongoose.model('Journey', journeySchema);
module.exports.EXIT_REASONS = EXIT_REASONS;
