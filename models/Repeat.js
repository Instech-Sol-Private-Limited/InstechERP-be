const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] };
const KINDS = ['bill', 'invoice'];
const MONTHS = [1, 3, 6, 12];

// A bill or an invoice that comes back. Each new one is a copy of the last, made by utils/accounts/repeats.js.
const repeatSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: KINDS, required: true },
    name: { type: String, trim: true, maxlength: 200, default: '' },
    everyMonths: { type: Number, enum: { values: MONTHS, message: 'Choose how often it comes back' }, required: true },
    // Counted from here, so that the 31st stays the last day of the month after a shorter one.
    startOn: { ...day, required: true },
    turn: { type: Number, default: 1 }, // how many times `everyMonths` the next one is after startOn
    nextOn: { ...day, required: true },
    paused: { type: Boolean, default: false },
    stopped: { type: String, trim: true, maxlength: 200, default: '' }, // why the ERP paused it by itself
    last: { type: mongoose.Schema.Types.Mixed, required: true }, // what was on the last one, in case it is deleted
    lastDay: { ...day, required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, minimize: false },
);

repeatSchema.index({ owner: 1, kind: 1 });
repeatSchema.index({ paused: 1, nextOn: 1 });

module.exports = mongoose.model('Repeat', repeatSchema);
Object.assign(module.exports, { KINDS, MONTHS });
