const mongoose = require('mongoose');

// Someone the company buys from.
const vendorSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Name is required'], trim: true, maxlength: 120 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120, default: '' },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    taxNumber: { type: String, trim: true, maxlength: 40, default: '' }, // NTN or CNIC
    filer: { type: Boolean, default: false }, // on the FBR Active Taxpayers List
    taxKind: { type: String, trim: true, default: 'none' }, // a key of the withholding rates in Accounts settings
    payTo: { type: String, trim: true, maxlength: 500, default: '' }, // where to send the money
    payDays: { type: Number, min: 0, max: 365, default: 14 },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true },
);

vendorSchema.index({ owner: 1, name: 1 });

module.exports = mongoose.model('Vendor', vendorSchema);
