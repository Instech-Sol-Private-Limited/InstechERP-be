const mongoose = require('mongoose');

const employeeSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employeeName: { type: String, required: [true, 'Employee name is required'], trim: true, maxlength: 90 },
    contactNumber: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    cnic: { type: String, trim: true, default: '' },
    designation: { type: String, trim: true, default: '' },
    department: { type: String, trim: true, default: '' },
    supervisor: { type: String, trim: true, default: '' },
    workLocation: { type: String, trim: true, default: '' },
    dateOfJoining: { type: Date, default: null },
    bankName: { type: String, trim: true, default: '' },
    bankAccountNumber: { type: String, trim: true, default: '' },
    bankAccountTitle: { type: String, trim: true, default: '' },
    shift: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift', default: null }, // null = company default
    basicSalary: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['active', 'inactive', 'terminated'], default: 'active' },
    notes: { type: String, trim: true, default: '' },
  },
  { timestamps: true }
);

employeeSchema.index({ owner: 1, employeeName: 1 });

module.exports = mongoose.model('Employee', employeeSchema);
