const mongoose = require('mongoose');

const KINDS = ['salary', 'unpaid_days', 'leave', 'gratuity', 'notice', 'loan', 'tax', 'eobi', 'other'];
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// The last payment to someone who leaves. One for each offboarding.
const settlementSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    journey: { type: mongoose.Schema.Types.ObjectId, ref: 'Journey', required: true, unique: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    employeeName: { type: String, required: true },
    designation: { type: String, default: '' },
    lastDay: { type: String, required: true },
    basicSalary: { type: Number, default: 0 },
    lines: [
      {
        _id: false,
        kind: { type: String, enum: KINDS, default: 'other' },
        side: { type: String, enum: ['add', 'take'], required: true },
        label: { type: String, required: [true, 'Every line needs a name'], trim: true, maxlength: 120 },
        detail: { type: String, trim: true, maxlength: 300, default: '' },
        amount: { type: Number, required: true, min: [0, 'Amounts cannot be negative'] },
      },
    ],
    hints: [String], // things to check that the ERP cannot decide
    eobiEmployer: { type: Number, default: 0, min: 0 },
    adjustments: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PayAdjustment' }], // included in the lines
    net: { type: Number, default: 0 }, // negative: they owe the company
    status: { type: String, enum: ['draft', 'waiting', 'approved', 'paid'], default: 'draft' },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    preparedBy: user,
    decidedBy: user,
    decidedAt: { type: Date, default: null },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    paidOn: { type: String, default: null },
    expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null },
  },
  { timestamps: true },
);

settlementSchema.pre('validate', function (next) {
  this.net = Math.round(this.lines.reduce((s, l) => s + (l.side === 'add' ? 1 : -1) * (l.amount || 0), 0));
  next();
});

settlementSchema.index({ owner: 1, status: 1 });

module.exports = mongoose.model('Settlement', settlementSchema);
module.exports.KINDS = KINDS;
