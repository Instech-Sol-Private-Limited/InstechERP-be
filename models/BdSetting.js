const mongoose = require('mongoose');

const names = { type: [{ type: String, trim: true, maxlength: 60 }], default: [] };

const bdSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    profiles: names, // the Upwork profiles proposals are sent from
    niches: { ...names, default: ['WordPress', 'Shopify', 'Full Stack', 'Web Development', 'Web Design', 'Mobile App', 'Automation', 'SEO/GEO'] },
    followUpDays: { type: Number, min: 1, max: 30, default: 2 },
    incentivePercent: { type: Number, min: 0, max: 100, default: 4 },
    rates: [{ _id: false, user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, percent: { type: Number, min: 0, max: 100, required: true } }],
    targets: { type: Map, of: Number, default: {} },
  },
  { timestamps: true },
);

module.exports = mongoose.model('BdSetting', bdSettingSchema);
