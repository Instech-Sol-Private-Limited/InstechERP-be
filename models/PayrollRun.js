const mongoose = require('mongoose');

const payrollRunSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    month: { type: String, required: true, match: [/^\d{4}-\d{2}$/, 'Month must be YYYY-MM'], index: true },
    title: { type: String, trim: true, default: '' },
    payrolls: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
    employeeCount: { type: Number, default: 0 },
    grossTotal: { type: Number, default: 0 },
    netTotal: { type: Number, default: 0 },
    deductionsTotal: { type: Number, default: 0 },
    currency: { type: String, enum: ['PKR'], default: 'PKR' },
    status: {
      type: String,
      enum: ['draft', 'submitted', 'under_review', 'amendment_requested', 'approved', 'rejected', 'paid'],
      default: 'submitted',
      index: true,
    },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    reviewComment: { type: String, trim: true, maxlength: 1000, default: '' },
    amendmentReason: { type: String, trim: true, maxlength: 1000, default: '' },
    submittedAt: { type: Date, default: Date.now },
    reviewedAt: { type: Date, default: null },
    approvedAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    history: [
      {
        action: String,
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        comment: String,
        at: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('PayrollRun', payrollRunSchema);
