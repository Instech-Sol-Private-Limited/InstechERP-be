const mongoose = require('mongoose');

// What the company decided for its policies and could not be read from the rest of the ERP (utils/hr/policyFacts.js).
const policySettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    answers: { type: [{ _id: false, key: { type: String, required: true }, value: { type: String, required: true, trim: true, maxlength: 600 } }], default: [] },
    added: { type: [String], default: [] }, // the written policies it got as drafts, so a deleted one does not come back
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('PolicySetting', policySettingSchema);
