const mongoose = require('mongoose');

// A month that is over, as it was counted then. Later changes to the rules do not touch it.
const soldierMonthSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    person: { type: mongoose.Schema.Types.ObjectId, required: true },
    month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    rank: { type: Number, required: true },
    points: [Number], // one for each part
    total: { type: Number, required: true },
    suit: { type: Number, required: true },
    counts: { type: mongoose.Schema.Types.Mixed, default: {} }, // how often each rule gave points
  },
  { timestamps: true, minimize: false },
);
soldierMonthSchema.index({ person: 1, month: 1 }, { unique: true });
soldierMonthSchema.index({ owner: 1, month: 1 });

module.exports = mongoose.model('SoldierMonth', soldierMonthSchema);
