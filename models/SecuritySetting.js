const mongoose = require('mongoose');

// Who has to use two-step sign-in. Everybody else can still choose it under My account.
const REQUIRE = ['nobody', 'staff', 'everybody']; // staff = every login that is not a portal login

const securitySettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    twoStepFor: { type: String, enum: REQUIRE, default: 'nobody' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('SecuritySetting', securitySettingSchema);
module.exports.REQUIRE = REQUIRE;
