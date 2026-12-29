const mongoose = require('mongoose');

// One person's confirmation of one version. A new version has to be confirmed again.
const policyAcknowledgementSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    policy: { type: mongoose.Schema.Types.ObjectId, ref: 'Policy', required: true },
    version: { type: Number, required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
  },
  { timestamps: true },
);

policyAcknowledgementSchema.index({ policy: 1, version: 1, employee: 1 }, { unique: true });
policyAcknowledgementSchema.index({ employee: 1 });

module.exports = mongoose.model('PolicyAcknowledgement', policyAcknowledgementSchema);
