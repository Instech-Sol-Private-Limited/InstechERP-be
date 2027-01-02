const mongoose = require('mongoose');

// Where the portal allows people to check in and out, and how a day is counted.
const attendanceSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    officeOnly: { type: Boolean, default: false },
    latitude: { type: Number, min: -90, max: 90, default: null },
    longitude: { type: Number, min: -180, max: 180, default: null },
    radius: { type: Number, min: [30, 'The distance must be at least 30 metres'], max: [5000, 'The distance cannot be more than 5000 metres'], default: 150 }, // metres
    // How a day is counted (utils/attendanceRules.js). Empty = this is not looked at.
    earlyLeaveMinutes: { type: Number, min: [0, 'The minutes cannot be negative'], max: [240, 'Allow at most 240 minutes'], default: null },
    overtimeAfterMinutes: { type: Number, min: [0, 'The minutes cannot be negative'], max: [600, 'Allow at most 600 minutes'], default: null },
    // Absent days are taken off the salary, so both are off until somebody turns them on, and never reach further back.
    noRecordAbsent: { type: Boolean, default: false },
    noRecordAbsentSince: { type: String, default: '' },
    missingCheckOutAbsent: { type: Boolean, default: false },
    missingCheckOutAbsentSince: { type: String, default: '' },
    // Corrections employees may ask for: how many days back, and how many a month (0 = no limit).
    correctionDays: { type: Number, min: [1, 'Allow at least 1 day'], max: [90, 'Allow at most 90 days'], default: 14 },
    correctionLimit: { type: Number, min: [0, 'The limit cannot be negative'], max: [31, 'A month has at most 31 days'], default: 5 },
    // Days of leave a year, for everybody. Empty = no balance is kept (utils/leave.js).
    leave: {
      annual: { type: Number, min: [0, 'The days cannot be negative'], max: [60, 'Allow at most 60 days'], default: null },
      sick: { type: Number, min: [0, 'The days cannot be negative'], max: [60, 'Allow at most 60 days'], default: null },
      casual: { type: Number, min: [0, 'The days cannot be negative'], max: [60, 'Allow at most 60 days'], default: null },
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AttendanceSetting', attendanceSettingSchema);
