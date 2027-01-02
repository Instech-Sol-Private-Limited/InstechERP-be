const mongoose = require('mongoose');

// A bank account, wallet or cash box. Its balance is worked out from what was paid in and out (utils/accounts/ledger.js).
const moneyAccountSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Name is required'], trim: true, maxlength: 80 },
    kind: { type: String, enum: ['bank', 'wallet', 'cash'], default: 'bank' },
    currency: { type: String, enum: ['PKR', 'USD'], default: 'PKR' },
    openingBalance: { type: Number, default: 0 },
    openingDate: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    archived: { type: Boolean, default: false },
    // What the bank statement said at the end of a month.
    checks: [{ _id: false, month: String, balance: Number, note: { type: String, trim: true, maxlength: 300, default: '' }, at: Date, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } }],
    statementColumns: { type: Map, of: String, default: undefined }, // the headings its bank uses, as somebody chose them
  },
  { timestamps: true },
);

moneyAccountSchema.index({ owner: 1 });

module.exports = mongoose.model('MoneyAccount', moneyAccountSchema);
