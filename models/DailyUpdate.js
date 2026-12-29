const mongoose = require('mongoose');

const text = { type: String, trim: true, maxlength: 1500, default: '' };

// The daily stand-up in writing.
const dailyUpdateSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    done: text,
    plan: { ...text, required: [true, 'Write what you will work on'] },
    blocked: text,
  },
  { timestamps: true },
);

dailyUpdateSchema.index({ employee: 1, day: 1 }, { unique: true });

module.exports = mongoose.model('DailyUpdate', dailyUpdateSchema);
