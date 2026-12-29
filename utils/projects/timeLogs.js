// Who may approve logged hours: a project manager for the people on their projects, but never their own hours or hours
// they wrote down themselves. Everything else is for an admin, the Operations Manager or the Super Admin.
const { hasFullAccess } = require('../roles');
const { same } = require('../hr/access');

const approvesAll = (user) => user.role === 'admin' || hasFullAccess(user);
const mayApprove = (user, log) => approvesAll(user) || (user.role === 'project_manager' && !!log.employee && !same(log.employee, user.employee) && !same(log.loggedBy, user._id));

module.exports = { approvesAll, mayApprove };
