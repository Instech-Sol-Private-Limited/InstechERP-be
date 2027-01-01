const mongoose = require('mongoose');

const time = { type: String, match: [/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Choose a time on a quarter of an hour'], required: true };

// When people can book the founder. Without hours nobody can.
const meetingSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    // In the company's time. When `to` is not after `from`, it ends on the next day.
    hours: [{ _id: false, day: { type: Number, min: 0, max: 6, required: true }, from: time, to: time }],
    gap: { type: Number, enum: [0, 15, 30, 60], default: 15 }, // minutes kept free around a meeting
    notice: { type: Number, enum: [1, 4, 12, 24, 48], default: 4 }, // hours
    ahead: { type: Number, enum: [14, 30, 60], default: 30 }, // days
    confirm: { type: Boolean, default: false }, // the founder says yes to each one first
    link: { type: String, trim: true, maxlength: 500, default: '' },
    busy: [{ start: { type: Date, required: true }, end: { type: Date, required: true }, note: { type: String, trim: true, maxlength: 120, default: '' } }],
  },
  { timestamps: true },
);

module.exports = mongoose.model('MeetingSetting', meetingSettingSchema);
