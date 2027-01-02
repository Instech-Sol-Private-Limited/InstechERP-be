const mongoose = require('mongoose');

// Company property somebody has: a laptop, a phone, an access card.
const employeeAssetSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    equipment: { type: mongoose.Schema.Types.ObjectId, ref: 'Equipment', default: null }, // the thing itself (utils/operations/equipment.js)
    name: { type: String, required: [true, 'Say what it is'], trim: true, maxlength: 90 },
    tag: { type: String, trim: true, maxlength: 90, default: '' }, // serial number or label
    givenOn: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    returnedOn: { type: String, default: null },
    note: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true },
);

employeeAssetSchema.index({ owner: 1, employee: 1 });
// One thing is with one person at a time.
employeeAssetSchema.index({ equipment: 1 }, { unique: true, partialFilterExpression: { equipment: { $type: 'objectId' }, returnedOn: null } });

module.exports = mongoose.model('EmployeeAsset', employeeAssetSchema);
