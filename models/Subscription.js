const mongoose = require('mongoose');

const KINDS = ['software', 'domain', 'hosting', 'internet', 'phone', 'insurance', 'service', 'other'];
const MONTHS = [1, 3, 6, 12, 24, 36];
const day = { type: String, default: null, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] };

// Something the company pays for again and again. With `repeat`, the price and rhythm are those of the repeating bill.
const subscriptionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Say what it is'], trim: true, maxlength: 120 },
    kind: { type: String, enum: KINDS, default: 'software' },
    provider: { type: String, trim: true, maxlength: 120, default: '' },
    purpose: { type: String, trim: true, maxlength: 300, default: '' },
    repeat: { type: mongoose.Schema.Types.ObjectId, ref: 'Repeat', default: null },
    amount: { type: Number, min: [0, 'The price cannot be below zero'], default: 0 },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'USD' },
    everyMonths: { type: Number, enum: { values: MONTHS, message: 'Choose how often it is paid' }, default: 1 },
    renewsOn: { ...day, required: [true, 'Choose when it renews'] },
    renewsItself: { type: Boolean, default: true },
    noticeDays: { type: Number, min: 0, max: 365, default: 0 }, // how long before that it has to be cancelled
    responsible: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    seats: { type: Number, min: 0, max: 10000, default: 0 }, // 0 = not counted by person
    people: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }], // who can use it
    loginAt: { type: String, trim: true, maxlength: 200, default: '' }, // where the login is kept, never the password
    link: { type: String, trim: true, maxlength: 500, default: '' },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    endedOn: day,
  },
  { timestamps: true },
);

subscriptionSchema.index({ owner: 1, endedOn: 1, name: 1 });
subscriptionSchema.index({ people: 1 });

module.exports = mongoose.model('Subscription', subscriptionSchema);
Object.assign(module.exports, { KINDS, MONTHS });
