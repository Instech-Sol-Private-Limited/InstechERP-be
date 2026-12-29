const mongoose = require('mongoose');

// Where the portal allows people to check in and out.
const attendanceSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    officeOnly: { type: Boolean, default: false },
    latitude: { type: Number, min: -90, max: 90, default: null },
    longitude: { type: Number, min: -180, max: 180, default: null },
    radius: { type: Number, min: [30, 'The distance must be at least 30 metres'], max: [5000, 'The distance cannot be more than 5000 metres'], default: 150 }, // metres
    // Corrections employees may ask for: how many days back, and how many a month (0 = no limit).
    correctionDays: { type: Number, min: [1, 'Allow at least 1 day'], max: [90, 'Allow at most 90 days'], default: 14 },
    correctionLimit: { type: Number, min: [0, 'The limit cannot be negative'], max: [31, 'A month has at most 31 days'], default: 5 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AttendanceSetting', attendanceSettingSchema);
