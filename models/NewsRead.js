const mongoose = require('mongoose');

// One person has read one piece of news, and confirmed it where that was asked for.
const newsReadSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    news: { type: mongoose.Schema.Types.ObjectId, ref: 'News', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    confirmed: { type: Boolean, default: false },
  },
  { timestamps: true },
);
newsReadSchema.index({ news: 1, user: 1 }, { unique: true });
newsReadSchema.index({ user: 1 });

module.exports = mongoose.model('NewsRead', newsReadSchema);
