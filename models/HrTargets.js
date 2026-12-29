const mongoose = require('mongoose');

// The company's targets for its HR figures, by figure (see utils/hr/metrics.js).
const hrTargetsSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    targets: { type: Map, of: Number, default: {} },
  },
  { timestamps: true },
);

module.exports = mongoose.model('HrTargets', hrTargetsSchema);
