const mongoose = require('mongoose');

const EVERY = ['week', 'month', 'quarter', 'year', 'once'];

// Something the company has to file or pay by a date, again and again.
const taxDateSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: [true, 'Say what has to be done'], trim: true, maxlength: 160 },
    every: { type: String, enum: EVERY, default: 'month' },
    due: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    day: { type: Number, min: 1, max: 31, required: true }, // the 31st stays the last day of shorter months
    note: { type: String, trim: true, maxlength: 300, default: '' },
    template: { type: String, default: '' },
    finished: { type: Boolean, default: false }, // only for something that happens once
    done: [{ _id: false, due: String, on: String, reference: { type: String, trim: true, maxlength: 80, default: '' }, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } }],
  },
  { timestamps: true },
);

taxDateSchema.index({ owner: 1, due: 1 });

module.exports = mongoose.model('TaxDate', taxDateSchema);
module.exports.EVERY = EVERY;
