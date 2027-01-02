const mongoose = require('mongoose');

// A message from the company to everybody or to some departments. Rules that people have to follow are policies (Policy.js).
const newsSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: [true, 'Give the news a title'], trim: true, maxlength: 120 },
    body: { type: String, required: [true, 'Write the news'], trim: true, maxlength: 5000 },
    departments: [{ type: String, trim: true, maxlength: 80 }], // empty = everyone
    endsOn: { type: String, default: '' }, // YYYY-MM-DD, the last day on the home pages
    pinned: { type: Boolean, default: false },
    mustConfirm: { type: Boolean, default: false },
    publishedAt: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);
newsSchema.index({ owner: 1, publishedAt: -1 });

module.exports = mongoose.model('News', newsSchema);
