const mongoose = require('mongoose');

// One row per employee per day. `date` is the company's calendar day (YYYY-MM-DD),
// so it does not shift with the server's or browser's time zone.
const attendanceSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    date: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'] },
    status: { type: String, enum: ['present', 'late', 'half_day', 'absent', 'leave'], default: 'present' },
    checkIn: { type: Date, default: null },
    checkOut: { type: Date, default: null },
    lateMinutes: { type: Number, default: 0, min: 0 },
    // Who decided the status. A day set by HR is never changed by the attendance device.
    source: { type: String, enum: ['portal', 'device', 'hr', 'correction'], default: 'portal' },
    note: { type: String, trim: true, maxlength: 300, default: '' },
    leaveRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'LeaveRequest', default: null },
    // The approved correction behind these times. The device no longer changes the day.
    correction: { type: mongoose.Schema.Types.ObjectId, ref: 'AttendanceCorrection', default: null },
    markedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

attendanceSchema.index({ employee: 1, date: 1 }, { unique: true });
attendanceSchema.index({ owner: 1, date: 1 });

module.exports = mongoose.model('Attendance', attendanceSchema);
