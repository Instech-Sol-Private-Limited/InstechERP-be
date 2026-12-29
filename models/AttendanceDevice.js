const mongoose = require('mongoose');

// A Hikvision terminal that sends its punches to the ERP.
const attendanceDeviceSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Device name is required'], trim: true, maxlength: 60 },
    keyHash: { type: String, required: true, unique: true, select: false }, // the key itself is only shown once
    location: { type: String, trim: true, maxlength: 90, default: '' },
    active: { type: Boolean, default: true }, // off = its scans are refused
    lastSeenAt: { type: Date, default: null }, // any message, including heartbeats
    lastPunchAt: { type: Date, default: null },
    syncedUntil: { type: Date, default: null }, // stored records were fetched from the device up to here
  },
  { timestamps: true }
);

attendanceDeviceSchema.index({ owner: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('AttendanceDevice', attendanceDeviceSchema);
