const mongoose = require('mongoose');

const currencySettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    baseCurrency: { type: String, enum: ['PKR'], default: 'PKR' },
    foreignCurrency: { type: String, enum: ['USD'], default: 'USD' },
    usdToPkrRate: { type: Number, required: true, min: [1, 'USD to PKR rate must be greater than 0'], default: 280 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('CurrencySetting', currencySettingSchema);
