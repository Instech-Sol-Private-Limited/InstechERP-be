const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { ROLES, hasFullAccess, isPortalRole } = require('../utils/roles');

const permissionSchema = new mongoose.Schema({
  projects: { type: Boolean, default: false },
  payments: { type: Boolean, default: false },
  expenses: { type: Boolean, default: false },
  payrolls: { type: Boolean, default: false },
  employees: { type: Boolean, default: false },
  users: { type: Boolean, default: false },
  reports: { type: Boolean, default: false },
  resources: { type: Boolean, default: false },
  timeLogs: { type: Boolean, default: false },
}, { _id: false });

const MIN_PASSWORD = 10;

// What two-step sign-in needs (utils/security/twoStep.js). It never leaves the server.
const twoStepSchema = new mongoose.Schema({
  secret: { type: String, default: '' }, // encrypted
  waiting: { type: String, default: '' }, // a new one, until the first code from it was right
  codes: { type: [String], default: [] }, // recovery codes, hashed
  lastStep: { type: Number, default: 0 }, // a code works once
  since: { type: Date, default: null },
}, { _id: false });

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true, maxlength: [60, 'Name cannot exceed 60 characters'] },
    email: { type: String, required: [true, 'Email is required'], unique: true, lowercase: true, trim: true, match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email'] },
    password: { type: String, required: [true, 'Password is required'], minlength: [MIN_PASSWORD, `Password must be at least ${MIN_PASSWORD} characters`], select: false },
    currency: { type: String, default: 'USD', enum: ['USD', 'EUR', 'GBP', 'PKR', 'INR', 'CAD', 'AUD'] },
    avatar: { type: String, default: null },
    role: { type: String, enum: ROLES, default: 'admin' },
    permissions: { type: permissionSchema, default: () => ({}) },
    status: { type: String, enum: ['active', 'disabled'], default: 'active' },
    bdTeams: [{ type: String, enum: ['upwork', 'fiverr', 'outreach'] }], // which BD teams a BD works in (utils/bd/teams.js)
    // The HR record this login belongs to. Always set for portal logins; for staff it opens
    // their own timesheet and leave.
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    // Somebody else chose the password, so it has to be changed at the first sign-in.
    mustChangePassword: { type: Boolean, default: false },
    passwordExpiresAt: { type: Date, default: null },
    twoStepOn: { type: Boolean, default: false },
    twoStep: { type: twoStepSchema, default: null, select: false },
    // Raised to end every open sign-in of this login.
    session: { type: Number, default: 0 },
    // A role that waits for the Operations Manager or the Super Admin (utils/hr/logins.js).
    accessRequest: {
      type: new mongoose.Schema({
        role: { type: String, enum: ROLES.filter((r) => r !== 'superadmin'), required: true },
        fresh: { type: Boolean, default: false }, // the login is off until the answer
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        at: { type: Date, default: null },
      }, { _id: false }),
      default: null,
    },
    companyOwner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

userSchema.pre('validate', function (next) {
  if (hasFullAccess(this)) {
    this.permissions = { projects: true, payments: true, expenses: true, payrolls: true, employees: true, users: true, reports: true, resources: true, timeLogs: true };
  }
  if (this.role === 'hr') {
    this.permissions = { projects: false, payments: false, expenses: true, payrolls: true, employees: true, users: false, reports: false, resources: false, timeLogs: false };
  }
  if (this.role === 'project_manager') {
    this.permissions = { projects: true, payments: false, expenses: false, payrolls: false, employees: true, users: false, reports: true, resources: true, timeLogs: true };
  }
  if (this.role === 'accountant') {
    // Projects and employees are view-only for this role; the routes enforce that.
    this.permissions = { projects: true, payments: true, expenses: true, payrolls: true, employees: true, users: false, reports: true, resources: false, timeLogs: false };
  }
  if (isPortalRole(this.role) || this.role === 'bd_manager') {
    // These work through their own pages (portal, team, approvals), which check the role.
    this.permissions = { projects: false, payments: false, expenses: false, payrolls: false, employees: false, users: false, reports: false, resources: false, timeLogs: false };
  }
  if (this.role === 'admin') {
    const hasCustomPermissions = this.permissions && Object.keys(this.permissions.toObject ? this.permissions.toObject() : this.permissions).some((key) => this.permissions[key] === true);
    if (!hasCustomPermissions) this.permissions = { projects: true, payments: true, expenses: true, payrolls: false, employees: true, users: false, reports: true, resources: true, timeLogs: true };
    this.permissions.payrolls = false; // see utils/salaryAccess.js
  }
  next();
});

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  if (!this.isNew) this.session = (this.session || 0) + 1; // whoever knew the old password is signed out
  next();
});

userSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

userSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  delete obj.twoStep;
  delete obj.session;
  return obj;
};

userSchema.index({ companyOwner: 1 });
userSchema.index({ employee: 1 });

module.exports = mongoose.model('User', userSchema);
module.exports.MIN_PASSWORD = MIN_PASSWORD;
