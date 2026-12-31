const mongoose = require('mongoose');

const account = { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', default: null };

// Money that moved without being income or an expense: between two accounts, a correction on one of them, a loan
// the company got or repays, or money the owners put in or take out.
const moneyTransferSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    from: account,
    to: account,
    amountOut: { type: Number, min: 0, default: 0 }, // in the currency of `from`
    amountIn: { type: Number, min: 0, default: 0 }, // in the currency of `to`
    note: { type: String, trim: true, maxlength: 200, default: '' },
    purpose: { type: String, enum: ['', 'loan', 'owner'], default: '' },
    // Only for a company loan. `value` is the part of the loan itself, in the loan's currency.
    borrowed: { type: mongoose.Schema.Types.ObjectId, ref: 'CompanyLoan', default: null },
    value: { type: Number, min: 0, default: 0 },
    interest: { type: Number, min: 0, default: 0 }, // paid with it, in the loan's currency
    expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null }, // that interest
    dueBefore: { type: String, default: null }, // when the loan was due before this payment
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

moneyTransferSchema.index({ owner: 1, date: -1 });
moneyTransferSchema.index({ borrowed: 1 });

module.exports = mongoose.model('MoneyTransfer', moneyTransferSchema);
