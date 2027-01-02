const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] };
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// A bill to a client. What has been paid on it is the sum of the payments that point to it, so it is never stored here.
const invoiceSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: [true, 'Choose the project'] },
    // Given when it is sent, so that numbers have no gaps.
    number: { type: String, default: null },
    serial: { type: Number, default: null },
    status: { type: String, enum: ['draft', 'sent', 'void'], default: 'draft' },
    clientName: { type: String, required: [true, 'Say who the invoice is for'], trim: true, maxlength: 120 },
    clientEmail: { type: String, trim: true, lowercase: true, maxlength: 120, default: '' },
    clientAddress: { type: String, trim: true, maxlength: 400, default: '' },
    currency: { type: String, enum: ['USD', 'PKR'], required: true },
    issueDate: { ...day, required: true },
    dueDate: { ...day, required: true },
    lines: {
      type: [{ _id: false, text: { type: String, required: [true, 'Every line needs a description'], trim: true, maxlength: 300 }, quantity: { type: Number, min: 0, default: 1 }, price: { type: Number, min: 0, default: 0 } }],
      validate: { validator: (list) => list.length > 0 && list.length <= 50, message: 'Add between 1 and 50 lines' },
    },
    discount: { type: Number, min: 0, default: 0 },
    taxPercent: { type: Number, min: 0, max: 100, default: 0 },
    total: { type: Number, min: 0, default: 0 },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    reminders: [{ _id: false, at: Date, by: user, note: { type: String, trim: true, maxlength: 300 } }],
    // Made because an earlier one repeats (models/Repeat.js), and for which day. Never two for the same day.
    repeat: { type: mongoose.Schema.Types.ObjectId, ref: 'Repeat', default: null },
    repeatDay: { type: String, default: null },
    createdBy: user,
    sentAt: { type: Date, default: null },
    voidReason: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true },
);

const cents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
invoiceSchema.pre('validate', function (next) {
  const sum = cents(this.lines.reduce((s, l) => s + cents((l.quantity || 0) * (l.price || 0)), 0));
  if (this.discount > sum) this.invalidate('discount', 'The discount is larger than the invoice');
  const taxable = Math.max(sum - (this.discount || 0), 0);
  this.total = cents(taxable + cents((taxable * (this.taxPercent || 0)) / 100));
  next();
});

invoiceSchema.index({ owner: 1, status: 1, dueDate: 1 });
invoiceSchema.index({ project: 1 });
invoiceSchema.index({ owner: 1, serial: 1 }, { unique: true, partialFilterExpression: { serial: { $type: 'number' } } });

invoiceSchema.index({ repeat: 1, repeatDay: 1 }, { unique: true, partialFilterExpression: { repeatDay: { $type: 'string' } } });

module.exports = mongoose.model('Invoice', invoiceSchema);
