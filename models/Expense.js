const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: [true, 'Expense title is required'], trim: true, maxlength: 120 },
    category: { type: String, enum: ['software','office','salary','marketing','internet','equipment','tax','travel','utilities','rent','maintenance','interest','other'], default: 'other' },
    // Below zero only when an employee pays a loan back: paying it out was the expense.
    amount: { type: Number, required: true, validate: { validator(v) { return v >= 0 || this.origin === 'staff_loan'; }, message: 'Amount cannot be negative' } },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'PKR' },
    date: { type: Date, default: Date.now },
    paidBy: { type: String, trim: true, default: '' },
    paymentMethod: { type: String, trim: true, default: '' },
    vendor: { type: String, trim: true, default: '' },
    status: { type: String, enum: ['paid', 'pending'], default: 'paid' },
    note: { type: String, trim: true, maxlength: 300 },

    // Bills from suppliers (routes/bills.js). An expense that is still to be paid is a bill.
    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', default: null },
    billNumber: { type: String, trim: true, maxlength: 60, default: '' },
    dueDate: { type: String, default: null, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    link: { type: String, trim: true, maxlength: 500, default: '', match: [/^(https?:\/\/\S+)?$/i, 'The link must start with http:// or https://'] },
    approval: {
      status: { type: String, enum: ['none', 'waiting', 'approved', 'rejected'], default: 'none' },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      at: { type: Date, default: null },
      comment: { type: String, trim: true, maxlength: 500, default: '' },
    },
    taxWithheld: { type: Number, min: 0, default: 0 }, // held back from the supplier, in the expense's currency
    paidOn: { type: String, default: null }, // when it differs from the date of the bill
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', default: null },
    accountAmount: { type: Number, min: 0, default: null }, // only when the account has another currency
    // Written by the ERP itself, for example when a final settlement is paid. Such an expense changes only there.
    origin: { type: String, enum: ['', 'staff_loan', 'settlement', 'tax_deposit', 'connects', 'company_loan'], default: '' },
    // Made because an earlier one repeats (models/Repeat.js), and for which day. Never two for the same day.
    repeat: { type: mongoose.Schema.Types.ObjectId, ref: 'Repeat', default: null },
    repeatDay: { type: String, default: null },
    // Somebody in Accounts looked at it and said it is right. `about` is 'double' when they said so while
    // entering it, and `twice` that it looked like another one.
    looked: { by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, at: { type: Date, default: null }, about: { type: String, enum: ['', 'double', 'all'], default: '' }, twice: { type: Boolean, default: false } },
    notAsset: { type: Boolean, default: false }, // equipment that is too small for the list of property
  },
  { timestamps: true }
);

expenseSchema.index({ owner: 1, date: -1 });
expenseSchema.index({ owner: 1, status: 1, dueDate: 1 });

expenseSchema.index({ repeat: 1, repeatDay: 1 }, { unique: true, partialFilterExpression: { repeatDay: { $type: 'string' } } });

module.exports = mongoose.model('Expense', expenseSchema);
