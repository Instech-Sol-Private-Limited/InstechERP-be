const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Employee = require('../models/Employee');
const Designation = require('../models/Designation');
const { accessOf } = require('../utils/development/areas');
const { hasFullAccess, isPortalRole } = require('../utils/roles');

// All that works until someone has replaced the password they were given.
const BEFORE_NEW_PASSWORD = ['/api/auth/me', '/api/auth/change-password'];

// Adds what the designation decides to the signed-in user.
async function addDesignation(user) {
  const employee = user.employee && (await Employee.findById(user.employee).select('status designation designationRef').lean());
  const designation = employee?.designationRef && (await Designation.findById(employee.designationRef).select('name role access').lean());
  user.designation = designation?.name || employee?.designation || '';
  user.access = accessOf(user.role, designation);
  return employee;
}
const sessionUser = (user) => ({ ...user.toJSON(), designation: user.designation, access: user.access });

const protect = async (req, res, next) => {
  try {
    let token;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) token = req.headers.authorization.split(' ')[1];
    if (!token) return res.status(401).json({ success: false, message: 'Not authorized. No token provided.' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('-password');
    if (!user) return res.status(401).json({ success: false, message: 'User no longer exists.' });
    if (user.status === 'disabled') return res.status(403).json({ success: false, message: 'Your account is disabled.' });
    const employee = await addDesignation(user);
    if (isPortalRole(user.role) && employee?.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Your employee record is no longer active.' });
    }
    if (user.mustChangePassword && !BEFORE_NEW_PASSWORD.includes(req.originalUrl.split('?')[0].replace(/\/$/, ''))) {
      return res.status(403).json({ success: false, code: 'NEW_PASSWORD_NEEDED', message: 'Choose your own password first.' });
    }
    req.user = user;
    req.companyOwnerId = user.role === 'superadmin' ? user._id : (user.companyOwner || user.createdBy || user._id);
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError') return res.status(401).json({ success: false, message: 'Invalid token.' });
    if (err.name === 'TokenExpiredError') return res.status(401).json({ success: false, message: 'Token expired. Please log in again.' });
    next(err);
  }
};

// Whatever the Super Admin may do, the Operations Manager may do too.
const restrictTo = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user?.role) && !(roles.includes('superadmin') && hasFullAccess(req.user))) return res.status(403).json({ success: false, message: 'You do not have permission to perform this action.' });
  next();
};

const requirePermission = (permission) => (req, res, next) => {
  if (hasFullAccess(req.user) || req.user?.permissions?.[permission]) return next();
  return res.status(403).json({ success: false, message: `Missing ${permission} permission.` });
};

module.exports = { addDesignation, sessionUser, protect, restrictTo, requirePermission };
