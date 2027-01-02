const mongoose = require('mongoose');

// A row of a bank statement. It only says what the bank says: the money itself stays in the payments, bills and
// transfers it is matched with.
const bankLineSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', required: true },
    statement: { type: mongoose.Schema.Types.ObjectId, ref: 'BankStatement', required: true },
    day: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    text: { type: String, trim: true, maxlength: 300, default: '' },
    amount: { type: Number, required: true }, // below zero is money out
    balance: { type: Number, default: null }, // after this row
    place: { type: Number, required: true }, // the order within a day
    key: { type: String, required: true }, // what makes the row itself, so an overlapping statement does not add it again
    // What it is in the ERP. `key` is "expense:<id>", and one record can only be behind one row of an account.
    records: [{ _id: false, kind: { type: String, required: true }, id: { type: mongoose.Schema.Types.ObjectId, required: true }, key: { type: String, required: true } }],
    byErp: { type: Boolean, default: false }, // matched by itself
    keepOpen: { type: Boolean, default: false }, // a match was undone, so the ERP does not make it again
    aside: { type: String, trim: true, maxlength: 300, default: '' }, // why it needs no record
    doneBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    doneAt: { type: Date, default: null },
  },
  { timestamps: true },
);

bankLineSchema.index({ account: 1, key: 1 }, { unique: true });
bankLineSchema.index({ account: 1, 'records.key': 1 }, { unique: true, partialFilterExpression: { 'records.key': { $type: 'string' } } });
bankLineSchema.index({ account: 1, day: 1, place: 1 });
bankLineSchema.index({ statement: 1 });

module.exports = mongoose.model('BankLine', bankLineSchema);
