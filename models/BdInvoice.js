const mongoose = require('mongoose');

// The invoice of a connects purchase, as it was uploaded. Kept apart from the purchase, so that lists stay light.
const bdInvoiceSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, trim: true, maxlength: 120, required: true },
    type: { type: String, enum: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'], required: true },
    data: { type: Buffer, required: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model('BdInvoice', bdInvoiceSchema);
