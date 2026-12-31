const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// A decision of the people who run the company, what they expected from it, and later what really happened.
const decisionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    shared: { type: Boolean, default: false }, // the other person with full access can read it too
    title: { type: String, required: [true, 'Write what you decided'], trim: true, maxlength: 160 },
    why: text(2000),
    expected: text(1000),
    decidedOn: { ...day, required: [true, 'Choose the day'] },
    lookBackOn: day,
    result: { type: String, enum: ['', 'good', 'mixed', 'bad'], default: '' },
    learned: text(2000),
    closedOn: day,
  },
  { timestamps: true },
);

decisionSchema.index({ owner: 1, by: 1, lookBackOn: 1 });

module.exports = mongoose.model('Decision', decisionSchema);
