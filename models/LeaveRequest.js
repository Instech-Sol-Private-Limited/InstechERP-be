const mongoose = require('mongoose');
const { approvalFields } = require('../utils/approvalStages');

const leaveRequestSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    type: { type: String, enum: ['annual', 'sick', 'casual', 'unpaid', 'other'], required: true },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    days: { type: Number, required: true, min: 1 }, // working days of the employee's shift
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    ...approvalFields,
    // The answer that settled it.
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reviewComment: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true }
);

leaveRequestSchema.index({ owner: 1, status: 1, startDate: -1 });
leaveRequestSchema.index({ employee: 1, startDate: -1 });

module.exports = mongoose.model('LeaveRequest', leaveRequestSchema);
