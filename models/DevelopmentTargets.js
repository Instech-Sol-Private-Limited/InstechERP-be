const mongoose = require('mongoose');

// The company's targets for its development figures, by figure (see utils/development/metrics.js).
const developmentTargetsSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    targets: { type: Map, of: Number, default: {} },
  },
  { timestamps: true },
);

module.exports = mongoose.model('DevelopmentTargets', developmentTargetsSchema);
