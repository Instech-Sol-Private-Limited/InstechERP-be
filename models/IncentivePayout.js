const mongoose = require('mongoose');

// An incentive that was really paid to somebody. What they earned is worked out from their projects.
const incentivePayoutSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    day: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    amount: { type: Number, required: true, min: [0.01, 'Enter the amount'] }, // USD
    note: { type: String, trim: true, maxlength: 300, default: '' },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

incentivePayoutSchema.index({ owner: 1, user: 1 });

module.exports = mongoose.model('IncentivePayout', incentivePayoutSchema);
