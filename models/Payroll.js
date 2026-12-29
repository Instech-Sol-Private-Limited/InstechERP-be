const mongoose = require('mongoose');

const payrollSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    employeeName: { type: String, required: [true, 'Employee name is required'], trim: true, maxlength: 90 },
    role: { type: String, trim: true, default: '' },
    department: { type: String, trim: true, default: '' },
    month: { type: String, required: true, match: [/^\d{4}-\d{2}$/, 'Month must be YYYY-MM'] },
    workingDays: { type: Number, default: 0, min: 0 },
    presentDays: { type: Number, default: 0, min: 0 },
    paidLeaves: { type: Number, default: 0, min: 0 },
    unpaidLeaves: { type: Number, default: 0, min: 0 },
    absentDays: { type: Number, default: 0, min: 0 },
    lateDays: { type: Number, default: 0, min: 0 },
    baseSalary: { type: Number, required: true, min: 0 },
    allowance: { type: Number, default: 0, min: 0 },
    bonus: { type: Number, default: 0, min: 0 },
    overtime: { type: Number, default: 0, min: 0 },
    deductions: { type: Number, default: 0, min: 0 },
    advance: { type: Number, default: 0, min: 0 },
    loanDeduction: { type: Number, default: 0, min: 0 },
    tax: { type: Number, default: 0, min: 0 },
    eobi: { type: Number, default: 0, min: 0 }, // the employee's share
    // Corrections of earlier months (models/PayAdjustment.js). Only the ERP writes these two.
    arrears: { type: Number, default: 0, min: 0 },
    recovery: { type: Number, default: 0, min: 0 },
    eobiEmployer: { type: Number, default: 0, min: 0 }, // paid by the company on top
    grossSalary: { type: Number, default: 0, min: 0 },
    netSalary: { type: Number, default: 0, min: 0 },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'PKR' },
    status: { type: String, enum: ['draft', 'pending', 'paid', 'hold'], default: 'pending' },
    paidDate: { type: Date, default: null },
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'MoneyAccount', default: null },
    accountAmount: { type: Number, min: 0, default: null }, // only when the account has another currency
    paymentMethod: { type: String, trim: true, default: 'Bank Transfer' },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

function calculatePayroll(target) {
  const gross = Number(target.baseSalary || 0) + Number(target.allowance || 0) + Number(target.bonus || 0) + Number(target.overtime || 0) + Number(target.arrears || 0);
  const totalDeductions = Number(target.deductions || 0) + Number(target.advance || 0) + Number(target.loanDeduction || 0) + Number(target.tax || 0) + Number(target.eobi || 0) + Number(target.recovery || 0);
  target.grossSalary = Math.max(gross, 0);
  target.netSalary = Math.max(gross - totalDeductions, 0);
  if (target.status === 'paid' && !target.paidDate) target.paidDate = new Date();
}

payrollSchema.pre('save', function (next) { calculatePayroll(this); next(); });
payrollSchema.pre('findOneAndUpdate', async function (next) {
  const update = this.getUpdate() || {};
  const patch = update.$set ? { ...update.$set } : { ...update };
  const fields = ['baseSalary','allowance','bonus','overtime','deductions','advance','loanDeduction','tax','eobi','arrears','recovery','status','paidDate'];
  if (fields.some((f) => patch[f] !== undefined)) {
    const existing = await this.model.findOne(this.getQuery()).lean();
    const merged = { ...(existing || {}), ...patch };
    calculatePayroll(merged);
    if (update.$set) {
      update.$set.grossSalary = merged.grossSalary;
      update.$set.netSalary = merged.netSalary;
      if (merged.paidDate && !patch.paidDate) update.$set.paidDate = merged.paidDate;
    } else {
      update.grossSalary = merged.grossSalary;
      update.netSalary = merged.netSalary;
      if (merged.paidDate && !patch.paidDate) update.paidDate = merged.paidDate;
    }
  }
  this.setUpdate(update);
  next();
});

payrollSchema.index({ owner: 1, month: -1 });

payrollSchema.index({ employee: 1, month: 1 });

module.exports = mongoose.model('Payroll', payrollSchema);
