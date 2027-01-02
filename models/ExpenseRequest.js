const mongoose = require('mongoose');
const { approvalFields } = require('../utils/approvalStages');

const EXPENSE_REQUEST_CATEGORIES = ['software', 'office', 'marketing', 'internet', 'equipment', 'tax', 'travel', 'utilities', 'rent', 'maintenance', 'other'];

// Money somebody asks for. It becomes an Expense, still to be paid, once every step approves it.
const expenseRequestSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requesterName: { type: String, trim: true, default: '' },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    title: { type: String, required: [true, 'Say what the money is for'], trim: true, maxlength: 120 },
    category: { type: String, enum: EXPENSE_REQUEST_CATEGORIES, default: 'other' },
    amount: { type: Number, required: [true, 'Amount is required'], min: [0.01, 'Amount must be more than 0'] },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'PKR' },
    date: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'] },
    vendor: { type: String, trim: true, maxlength: 120, default: '' },
    receiptLink: { type: String, trim: true, maxlength: 500, default: '', match: [/^(https?:\/\/\S+)?$/i, 'The receipt link must start with http:// or https://'] },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null },
    // null = they buy it themselves. Otherwise Operations does, once it is approved (utils/operations/buying.js).
    buy: {
      type: new mongoose.Schema({
        state: { type: String, enum: ['open', 'ordered', 'arrived', 'dropped'], default: 'open' },
        from: { type: String, trim: true, maxlength: 120, default: '' },
        orderedOn: { type: String, default: null },
        expectedOn: { type: String, default: null },
        arrivedOn: { type: String, default: null },
        note: { type: String, trim: true, maxlength: 300, default: '' },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      }, { _id: false }),
      default: null,
    },
    ...approvalFields,
  },
  { timestamps: true }
);

expenseRequestSchema.index({ owner: 1, status: 1, stage: 1 });
expenseRequestSchema.index({ requestedBy: 1, createdAt: -1 });

module.exports = mongoose.model('ExpenseRequest', expenseRequestSchema);
