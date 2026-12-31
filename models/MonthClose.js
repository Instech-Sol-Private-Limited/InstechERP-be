const mongoose = require('mongoose');

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// Closing the books of a month. Once closed, nothing dated in it can change.
const monthCloseSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    status: { type: String, enum: ['open', 'waiting', 'closed'], default: 'open' },
    ticks: [{ _id: false, key: String, at: Date, by: user }],
    sentBy: user,
    sentAt: { type: Date, default: null },
    closedBy: user,
    closedAt: { type: Date, default: null },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    result: { income: Number, expenses: Number, payroll: Number, profit: Number }, // PKR, as it was when it closed
    sheet: { type: mongoose.Schema.Types.Mixed, default: null }, // the balance sheet, as it was when it closed
  },
  { timestamps: true },
);

monthCloseSchema.index({ owner: 1, month: 1 }, { unique: true });

module.exports = mongoose.model('MonthClose', monthCloseSchema);
