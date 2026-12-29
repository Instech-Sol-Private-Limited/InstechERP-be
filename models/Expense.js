const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: [true, 'Expense title is required'], trim: true, maxlength: 120 },
    category: { type: String, enum: ['software','office','salary','marketing','internet','equipment','tax','travel','utilities','rent','maintenance','other'], default: 'other' },
    amount: { type: Number, required: true, min: [0, 'Amount cannot be negative'] },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'PKR' },
    date: { type: Date, default: Date.now },
    paidBy: { type: String, trim: true, default: '' },
    paymentMethod: { type: String, trim: true, default: '' },
    vendor: { type: String, trim: true, default: '' },
    status: { type: String, enum: ['paid', 'pending'], default: 'paid' },
    note: { type: String, trim: true, maxlength: 300 },
  },
  { timestamps: true }
);

expenseSchema.index({ owner: 1, date: -1 });

module.exports = mongoose.model('Expense', expenseSchema);
