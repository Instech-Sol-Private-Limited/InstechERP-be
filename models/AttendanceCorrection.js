const mongoose = require('mongoose');
const { approvalFields } = require('../utils/approvalStages');

const REASONS = ['forgot_in', 'forgot_out', 'forgot_both', 'device', 'client_visit', 'remote', 'wrong_status', 'other'];
const ref = (name) => ({ type: mongoose.Schema.Types.ObjectId, ref: name, default: null });

// What the day looked like before. Kept for good, and used to undo the correction.
const daySchema = new mongoose.Schema(
  {
    status: { type: String, default: 'no_record' },
    checkIn: { type: Date, default: null },
    checkOut: { type: Date, default: null },
    lateMinutes: { type: Number, default: 0 },
    source: { type: String, default: '' },
    note: { type: String, default: '' },
    leaveRequest: ref('LeaveRequest'),
    markedBy: ref('User'),
    correction: ref('AttendanceCorrection'),
  },
  { _id: false }
);

// An employee says a day in their timesheet is wrong. Nothing changes until it is approved.
const attendanceCorrectionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    date: { type: String, required: true },
    reason: { type: String, enum: { values: REASONS, message: 'Choose a reason' }, required: [true, 'Choose a reason'] },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    link: { type: String, trim: true, maxlength: 500, default: '' },
    before: { type: daySchema, default: () => ({}) },
    checkIn: { type: Date, required: true },
    checkOut: { type: Date, required: true },
    halfDay: { type: Boolean, default: false },
    ...approvalFields,
    reviewedBy: ref('User'),
    reviewedAt: { type: Date, default: null },
    reviewComment: { type: String, trim: true, maxlength: 500, default: '' },
    // Whether the salary of that month had already been made without this day.
    pay: {
      salaryMade: { type: Boolean, default: false },
      state: { type: String, enum: ['none', 'waiting', 'added', 'nothing'], default: 'none' },
      by: ref('User'),
      adjustment: ref('PayAdjustment'),
    },
    checkedBy: ref('User'),
    checkedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

attendanceCorrectionSchema.index({ owner: 1, status: 1, date: -1 });
attendanceCorrectionSchema.index({ employee: 1, date: -1 });
// One open request for a day.
attendanceCorrectionSchema.index({ employee: 1, date: 1 }, { unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_open_per_day' });

module.exports = mongoose.model('AttendanceCorrection', attendanceCorrectionSchema);
module.exports.REASONS = REASONS;
