const mongoose = require('mongoose');

const KINDS = ['laptop', 'computer', 'screen', 'phone', 'network', 'printer', 'power', 'furniture', 'vehicle', 'card', 'other'];
const GONE = ['sold', 'broken', 'lost', 'given_away'];
const day = { type: String, default: null, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] };

// One thing the company works with. Who has it is an EmployeeAsset; what it is worth is in the balance sheet.
const equipmentSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Say what it is'], trim: true, maxlength: 90 },
    kind: { type: String, enum: KINDS, default: 'other' },
    tag: { type: String, trim: true, maxlength: 90, default: '' }, // serial number or label
    place: { type: String, trim: true, maxlength: 90, default: '' }, // where it is while nobody has it
    boughtOn: day,
    warrantyUntil: day,
    serviceOn: day, // the next service, for an air conditioner or a UPS
    serviceMonths: { type: Number, min: 0, max: 60, default: 0 }, // and how often it comes back
    repairs: [{ sentOn: { ...day, required: true }, problem: { type: String, trim: true, maxlength: 300, required: [true, 'Say what is wrong'] }, where: { type: String, trim: true, maxlength: 120, default: '' }, backOn: day, result: { type: String, trim: true, maxlength: 300, default: '' } }],
    goneOn: day,
    goneWhy: { type: String, enum: ['', ...GONE], default: '' },
    note: { type: String, trim: true, maxlength: 300, default: '' },
    request: { type: mongoose.Schema.Types.ObjectId, ref: 'ExpenseRequest', default: null }, // what it was bought with
  },
  { timestamps: true },
);

equipmentSchema.index({ owner: 1, goneOn: 1, name: 1 });

module.exports = mongoose.model('Equipment', equipmentSchema);
Object.assign(module.exports, { KINDS, GONE });
