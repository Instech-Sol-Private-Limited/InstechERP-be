const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };

// What a profile costs and what is taken out of it, in USD: connects that were bought, and withdrawals to the bank.
const bdMoneySchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['connects', 'withdrawal'], required: true },
    day: { ...day, required: [true, 'Choose a date'] },
    profile: { type: String, trim: true, maxlength: 60, required: [true, 'Choose the profile'] },
    amount: { type: Number, required: [true, 'Enter the amount'], min: [0.01, 'Enter the amount'] },
    fee: { type: Number, min: [0, 'The fee cannot be negative'], default: 0 },
    expectedOn: day,
    arrivedOn: day,
    note: { type: String, trim: true, maxlength: 300, default: '' },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

bdMoneySchema.pre('validate', function (next) {
  if (this.kind === 'withdrawal' && this.fee > this.amount) this.invalidate('fee', 'The fee is larger than the amount');
  next();
});

bdMoneySchema.index({ owner: 1, kind: 1, day: -1 });

module.exports = mongoose.model('BdMoney', bdMoneySchema);
