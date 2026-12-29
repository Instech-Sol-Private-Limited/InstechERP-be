const mongoose = require('mongoose');

const account = { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', default: null };

// Money that moved without being income or an expense: between two accounts, or a correction on one of them.
const moneyTransferSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    from: account,
    to: account,
    amountOut: { type: Number, min: 0, default: 0 }, // in the currency of `from`
    amountIn: { type: Number, min: 0, default: 0 }, // in the currency of `to`
    note: { type: String, trim: true, maxlength: 200, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

moneyTransferSchema.index({ owner: 1, date: -1 });

module.exports = mongoose.model('MoneyTransfer', moneyTransferSchema);
