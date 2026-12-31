const mongoose = require('mongoose');

const rules = { weights: [[Number]], cut: [Number], points: { type: mongoose.Schema.Types.Mixed, default: null }, teamGoal: Number };

const avatarSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    mode: { type: String, enum: ['all', 'some', 'off'], default: 'all' },
    people: [{ type: mongoose.Schema.Types.ObjectId }], // who takes part when the mode is "some"
    showSuits: { type: Boolean, default: true }, // colleagues see each other's suit
    start: { type: String, required: true }, // the first month that counts
    ...rules,
    // Changed rules wait for the first of the next month.
    next: { type: { _id: false, from: String, ...rules }, default: null },
  },
  { timestamps: true },
);

// The collection keeps its first name, so nothing has to be moved.
module.exports = mongoose.model('AvatarSetting', avatarSettingSchema, 'soldiersettings');
