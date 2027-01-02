const mongoose = require('mongoose');

const day = { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] };

// One statement of a bank account that was uploaded. Its rows are in models/BankLine.js.
const bankStatementSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', required: true },
    name: { type: String, trim: true, maxlength: 200, default: '' }, // of the file
    from: day,
    until: day,
    balance: { type: Number, default: null }, // at the end of `until`
    added: { type: Number, default: 0 }, // rows that were not in an earlier one
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

bankStatementSchema.index({ owner: 1, account: 1, until: -1 });

module.exports = mongoose.model('BankStatement', bankStatementSchema);
