const mongoose = require('mongoose');

// One successful scan, as the device reported it. Attendance is worked out from these.
const punchSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    device: { type: mongoose.Schema.Types.ObjectId, ref: 'AttendanceDevice', required: true },
    personId: { type: String, required: true }, // matches Employee.deviceUserId
    personName: { type: String, default: '' },
    time: { type: Date, required: true },
  },
  { timestamps: true }
);

// Devices resend events they are not sure arrived.
punchSchema.index({ owner: 1, personId: 1, time: 1 }, { unique: true });

module.exports = mongoose.model('Punch', punchSchema);
