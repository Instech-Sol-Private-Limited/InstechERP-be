const mongoose = require('mongoose');

// The company's targets for its project figures, by figure (see utils/projects/metrics.js).
const deliveryTargetsSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    targets: { type: Map, of: Number, default: {} },
  },
  { timestamps: true },
);

module.exports = mongoose.model('DeliveryTargets', deliveryTargetsSchema);
