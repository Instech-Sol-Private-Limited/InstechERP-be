const mongoose = require('mongoose');

// Money that corrects an earlier salary. It goes onto the next salary that is not approved yet, so an
// approved sheet or a closed month never changes.
const payAdjustmentSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    month: { type: String, required: true }, // the month it corrects
    side: { type: String, enum: ['add', 'take'], required: true },
    amount: { type: Number, required: true, min: [1, 'Enter an amount'] },
    currency: { type: String, enum: ['PKR', 'USD'], default: 'PKR' },
    from: { type: String, enum: ['attendance', 'payroll'], required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Where it was paid. Both empty: still waiting for a salary.
    payroll: { type: mongoose.Schema.Types.ObjectId, ref: 'Payroll', default: null },
    settlement: { type: mongoose.Schema.Types.ObjectId, ref: 'Settlement', default: null },
  },
  { timestamps: true }
);

payAdjustmentSchema.index({ owner: 1, payroll: 1, settlement: 1 });
payAdjustmentSchema.index({ employee: 1 });

module.exports = mongoose.model('PayAdjustment', payAdjustmentSchema);
