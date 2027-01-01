const mongoose = require('mongoose');

const employeeSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employeeName: { type: String, required: [true, 'Employee name is required'], trim: true, maxlength: 90 },
    contactNumber: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    // Made by the ERP at Hostinger (utils/hr/companyEmail.js). `email` above can be a private address.
    companyEmail: { type: String, trim: true, lowercase: true, default: '' },
    companyEmailTyped: { type: Boolean, default: false }, // HR typed one that existed already, so they can correct it
    // null = not invited. While it waits, `next` is when it is tried again (utils/hr/slackInvites.js).
    slackInvite: { type: new mongoose.Schema({ state: { type: String, enum: ['waiting', 'sent', 'failed'] }, at: Date, tries: Number, next: Date }, { _id: false }), default: null },
    // When HR last emailed them how to sign in, and where to (utils/hr/accessEmail.js).
    accessSent: { type: new mongoose.Schema({ at: Date, to: String }, { _id: false }), default: null },
    cnic: { type: String, trim: true, default: '' },
    // The person keeps these up to date under My account.
    address: { type: String, trim: true, maxlength: 300, default: '' },
    birthday: { type: String, default: '' }, // YYYY-MM-DD
    emergencyName: { type: String, trim: true, maxlength: 90, default: '' },
    emergencyPhone: { type: String, trim: true, maxlength: 40, default: '' },
    designation: { type: String, trim: true, default: '' }, // the name; kept the same as the record below
    // Decides their role and access. Empty for people added before the list of designations.
    designationRef: { type: mongoose.Schema.Types.ObjectId, ref: 'Designation', default: null },
    department: { type: String, trim: true, default: '' },
    // The login of the manager whose team this person is in.
    manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    supervisor: { type: String, trim: true, default: '' },
    workLocation: { type: String, trim: true, default: '' },
    dateOfJoining: { type: Date, default: null },
    bankName: { type: String, trim: true, default: '' },
    bankAccountNumber: { type: String, trim: true, default: '' },
    bankAccountTitle: { type: String, trim: true, default: '' },
    // The person's ID on the attendance device and in Hik-Connect. Empty = not on the device.
    deviceUserId: { type: String, trim: true, maxlength: 64, default: '' },
    // Can check in from the portal anywhere, even when the company has an office location or a device.
    worksRemotely: { type: Boolean, default: false },
    shift: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift', default: null }, // null = company default
    basicSalary: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['active', 'inactive', 'terminated'], default: 'active' },
    notes: { type: String, trim: true, default: '' },
    employmentType: { type: String, enum: ['full_time', 'part_time', 'contract', 'internship'], default: 'full_time' },
    // Both null = there is no probation on record.
    probationEndsOn: { type: Date, default: null },
    confirmedOn: { type: Date, default: null },
    // Filled in when offboarding is finished.
    lastWorkingDay: { type: Date, default: null },
    exitReason: { type: String, trim: true, default: '' },
  },
  { timestamps: true }
);

employeeSchema.index({ owner: 1, employeeName: 1 });
employeeSchema.index({ owner: 1, deviceUserId: 1 });
employeeSchema.index({ manager: 1 });
employeeSchema.index({ designationRef: 1 });
employeeSchema.index({ 'slackInvite.state': 1, 'slackInvite.next': 1 });

module.exports = mongoose.model('Employee', employeeSchema);
