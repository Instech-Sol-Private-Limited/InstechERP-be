const mongoose = require('mongoose');
const paymentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
    },
    date: {
      type: Date,
      required: [true, 'Payment date is required'],
      default: Date.now,
    },
    // For hourly: hours worked in this session
    hours: {
      type: Number,
      default: null,
      min: [0, 'Hours cannot be negative'],
    },
    // Rate used for this payment (snapshot)
    rateSnapshot: {
      type: Number,
      default: null,
    },
    // Gross amount received before platform/service fees
    currency: { type: String, enum: ['USD', 'PKR'], default: 'USD' },
    exchangeRateSnapshot: { type: Number, default: 280 },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [0, 'Amount cannot be negative'],
    },
    feeAmount: { type: Number, default: 0, min: [0, 'Fee cannot be negative'] },
    taxAmount: { type: Number, default: 0, min: [0, 'Tax cannot be negative'] },
    netAmount: { type: Number, default: 0, min: [0, 'Net amount cannot be negative'] },
    status: { type: String, enum: ['received', 'pending'], default: 'received' },
    paymentMethod: { type: String, trim: true, default: null },
    note: {
      type: String,
      trim: true,
      maxlength: [300, 'Note cannot exceed 300 characters'],
    },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', default: null },
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', default: null },
    accountAmount: { type: Number, min: 0, default: null }, // only when the account has another currency
    // Cumulative total at the time of this payment (for the project)
    cumulativeTotal: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

// Payment totals are recalculated in route/service helpers so currency conversion stays accurate.

paymentSchema.index({ project: 1, date: 1 });
paymentSchema.index({ user: 1, date: -1 });
paymentSchema.index({ invoice: 1 });

module.exports = mongoose.model('Payment', paymentSchema);
