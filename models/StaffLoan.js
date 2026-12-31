const mongoose = require('mongoose');

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// Money lent to an employee and taken back from their salary. What is left to repay follows from the salaries (utils/accounts/loans.js).
const staffLoanSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    employeeName: { type: String, required: true },
    kind: { type: String, enum: ['advance', 'loan'], default: 'advance' },
    amount: { type: Number, required: true, min: [1, 'Enter an amount'] }, // PKR
    instalment: { type: Number, required: true, min: [1, 'Enter how much to take back each month'] },
    startMonth: { type: String, required: true, match: [/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose the first month to take it back'] },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    status: { type: String, enum: ['waiting', 'approved', 'rejected', 'given'], default: 'waiting' },
    createdBy: user,
    decidedBy: user,
    decidedAt: { type: Date, default: null },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    givenOn: { type: String, default: null },
    expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null },
    settled: { type: Number, default: 0, min: 0 }, // taken back in a final settlement
    // Paid back by hand instead of from a salary. The money itself is an expense below zero.
    returns: [{ day: { type: String, required: true }, amount: { type: Number, required: true, min: [1, 'Enter an amount'] }, note: { type: String, trim: true, maxlength: 300, default: '' }, expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null }, by: user }],
    writtenOff: { amount: { type: Number, min: 0, default: 0 }, day: { type: String, default: null }, reason: { type: String, trim: true, maxlength: 500, default: '' }, by: user },
  },
  { timestamps: true },
);

staffLoanSchema.index({ owner: 1, status: 1 });
staffLoanSchema.index({ employee: 1 });

module.exports = mongoose.model('StaffLoan', staffLoanSchema);
