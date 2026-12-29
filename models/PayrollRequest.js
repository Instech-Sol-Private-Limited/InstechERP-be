const mongoose = require('mongoose');
const { approvalFields } = require('../utils/approvalStages');

const TOPICS = ['not_paid', 'unpaid_days', 'overtime', 'allowance', 'tax', 'loan', 'other'];

// An employee says a salary is wrong. It never goes to their manager, who may not see salaries.
const payrollRequestSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    payroll: { type: mongoose.Schema.Types.ObjectId, ref: 'Payroll', default: null },
    month: { type: String, required: true },
    topic: { type: String, enum: { values: TOPICS, message: 'Choose what is wrong' }, required: [true, 'Choose what is wrong'] },
    details: { type: String, trim: true, required: [true, 'Describe what is wrong'], maxlength: 1000 },
    link: { type: String, trim: true, maxlength: 500, default: '' },
    ...approvalFields,
    // What Accounts found. `none` means it is put right without changing the next salary.
    outcome: {
      side: { type: String, enum: ['add', 'take', 'none', null], default: null },
      amount: { type: Number, min: 0, default: 0 },
      currency: { type: String, enum: ['PKR', 'USD'], default: 'PKR' },
    },
    adjustment: { type: mongoose.Schema.Types.ObjectId, ref: 'PayAdjustment', default: null },
  },
  { timestamps: true }
);

payrollRequestSchema.index({ owner: 1, status: 1, createdAt: -1 });
payrollRequestSchema.index({ employee: 1, createdAt: -1 });
payrollRequestSchema.index({ employee: 1, month: 1 }, { unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_open_per_month' });

module.exports = mongoose.model('PayrollRequest', payrollRequestSchema);
module.exports.TOPICS = TOPICS;
