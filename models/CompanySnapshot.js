const mongoose = require('mongoose');

// The health figures as they were at the start of a week. Most of them cannot be worked out again later.
const companySnapshotSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    week: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // its Monday
    values: { type: mongoose.Schema.Types.Mixed, required: true }, // { [signal]: number or null }
  },
  { timestamps: true },
);

companySnapshotSchema.index({ owner: 1, week: 1 }, { unique: true });

module.exports = mongoose.model('CompanySnapshot', companySnapshotSchema);
