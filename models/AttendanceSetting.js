const mongoose = require('mongoose');

// Where the portal allows people to check in and out.
const attendanceSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    officeOnly: { type: Boolean, default: false },
    latitude: { type: Number, min: -90, max: 90, default: null },
    longitude: { type: Number, min: -180, max: 180, default: null },
    radius: { type: Number, min: [30, 'The distance must be at least 30 metres'], max: [5000, 'The distance cannot be more than 5000 metres'], default: 150 }, // metres
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AttendanceSetting', attendanceSettingSchema);
