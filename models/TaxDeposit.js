const mongoose = require('mongoose');

const KINDS = ['salary', 'vendor', 'eobi'];

// Tax or EOBI that was held back and has now been paid to the government. Amounts are in PKR.
const taxDepositSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: KINDS, required: true },
    month: { type: String, required: true, match: [/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose the month it is for'] },
    amount: { type: Number, required: true, min: [1, 'Enter an amount'] },
    paidOn: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    reference: { type: String, trim: true, maxlength: 80, default: '' }, // CPR or challan number
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', default: null },
    accountAmount: { type: Number, min: 0, default: null },
    // Salary tax and EOBI are a cost now, because only net salaries were counted before. Tax held back from a
    // supplier was already part of the bill, so it has no expense.
    expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

taxDepositSchema.index({ owner: 1, month: 1 });

module.exports = mongoose.model('TaxDeposit', taxDepositSchema);
module.exports.KINDS = KINDS;
