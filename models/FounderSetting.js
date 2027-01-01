const mongoose = require('mongoose');

// What the people who run the company call good, where it differs from the standard (utils/founder/health.js).
const founderSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    targets: { type: Map, of: Number, default: {} },
    setupHidden: { type: Boolean, default: false }, // the list of first steps was put away (utils/founder/setup.js)
  },
  { timestamps: true },
);

module.exports = mongoose.model('FounderSetting', founderSettingSchema);
