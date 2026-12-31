const mongoose = require('mongoose');

// A month that is over, as it was counted then. Later changes to the rules do not touch it.
const avatarMonthSchema = new mongoose.Schema(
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
avatarMonthSchema.index({ person: 1, month: 1 }, { unique: true });
avatarMonthSchema.index({ owner: 1, month: 1 });

// The collection keeps its first name, so nothing has to be moved.
module.exports = mongoose.model('AvatarMonth', avatarMonthSchema, 'soldiermonths');
