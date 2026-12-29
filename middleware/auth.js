const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Employee = require('../models/Employee');

const protect = async (req, res, next) => {
  try {
    let token;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) token = req.headers.authorization.split(' ')[1];
    if (!token) return res.status(401).json({ success: false, message: 'Not authorized. No token provided.' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('-password');
    if (!user) return res.status(401).json({ success: false, message: 'User no longer exists.' });
    if (user.status === 'disabled') return res.status(403).json({ success: false, message: 'Your account is disabled.' });
    if (user.role === 'employee' && !(await Employee.exists({ _id: user.employee, status: 'active' }))) {
      return res.status(403).json({ success: false, message: 'Your employee record is no longer active.' });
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

const restrictTo = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ success: false, message: 'You do not have permission to perform this action.' });
  next();
};

const requirePermission = (permission) => (req, res, next) => {
  if (req.user?.role === 'superadmin' || req.user?.permissions?.[permission]) return next();
  return res.status(403).json({ success: false, message: `Missing ${permission} permission.` });
};

module.exports = { protect, restrictTo, requirePermission };
