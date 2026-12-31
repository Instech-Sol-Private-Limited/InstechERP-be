const mongoose = require('mongoose');

// Something the company owns that is still worth money, such as a laptop, a car or a rent deposit. In PKR.
const companyAssetSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Say what it is'], trim: true, maxlength: 120 },
    kind: { type: String, enum: ['computer', 'furniture', 'vehicle', 'property', 'software', 'deposit', 'other'], default: 'computer' },
    amount: { type: Number, required: [true, 'Enter what it cost'], min: [1, 'Enter what it cost'] },
    boughtOn: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] },
    months: { type: Number, min: 0, max: 600, default: 36 }, // it loses its value evenly over these; 0 = it keeps it
    goneOn: { type: String, default: null, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] }, // sold, broken or paid back
    note: { type: String, trim: true, maxlength: 300, default: '' },
    expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense', default: null }, // the purchase it came from
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

companyAssetSchema.index({ owner: 1 });
companyAssetSchema.index({ expense: 1 }, { unique: true, partialFilterExpression: { expense: { $type: 'objectId' } } });

module.exports = mongoose.model('CompanyAsset', companyAssetSchema);
