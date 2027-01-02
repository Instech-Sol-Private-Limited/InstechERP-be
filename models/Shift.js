const mongoose = require('mongoose');

const TIME = [/^([01]\d|2[0-3]):[0-5]\d$/, 'Times must be HH:MM'];
const maybeTime = { type: String, default: '', match: [/^(([01]\d|2[0-3]):[0-5]\d)?$/, 'Times must be HH:MM'] };

// A shift that ends at or before its start time runs past midnight.
const shiftSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Shift name is required'], trim: true, maxlength: 60 },
    startTime: { type: String, required: [true, 'Start time is required'], match: TIME },
    endTime: { type: String, required: [true, 'End time is required'], match: TIME },
    // 0 = Sunday ... 6 = Saturday
    workingDays: {
      type: [Number],
      default: [1, 2, 3, 4, 5],
      validate: { validator: (days) => days.length > 0 && new Set(days).size === days.length && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6), message: 'Choose at least one working day' },
    },
    graceMinutes: { type: Number, default: 15, min: [0, 'Late allowance cannot be negative'], max: [240, 'Late allowance cannot be more than 240 minutes'] },
    // On a flexible shift people work `workMinutes` at any time between the start and the end, and are never late.
    kind: { type: String, enum: ['normal', 'flexible'], default: 'normal' },
    workMinutes: { type: Number, default: 480, min: [30, 'Enter at least half an hour of work'], max: [1440, 'A day has 24 hours'] },
    breakStart: maybeTime,
    breakEnd: maybeTime,
    breakPaid: { type: Boolean, default: true }, // the break counts as work time
    // Which scans of the device count as coming and as leaving. Empty = any.
    checkInFrom: maybeTime,
    checkInUntil: maybeTime,
    checkOutFrom: maybeTime,
    checkOutUntil: maybeTime,
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);

shiftSchema.path('endTime').validate(function (value) { return value !== this.startTime; }, 'Start and end time cannot be the same');
shiftSchema.path('breakEnd').validate(function (value) { return !value === !this.breakStart && (!value || value !== this.breakStart); }, 'Enter when the break starts and when it ends');
shiftSchema.index({ owner: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Shift', shiftSchema);
