const mongoose = require('mongoose');

// Company property somebody has: a laptop, a phone, an access card.
const employeeAssetSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    name: { type: String, required: [true, 'Say what it is'], trim: true, maxlength: 90 },
    tag: { type: String, trim: true, maxlength: 90, default: '' }, // serial number or label
    givenOn: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    returnedOn: { type: String, default: null },
    note: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true },
);

employeeAssetSchema.index({ owner: 1, employee: 1 });

module.exports = mongoose.model('EmployeeAsset', employeeAssetSchema);
