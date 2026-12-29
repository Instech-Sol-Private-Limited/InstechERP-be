// Who is who in the company. Every other file asks here instead of naming roles itself.

// People who sign in only to their own portal.
const PORTAL_ROLES = ['employee', 'developer', 'bd'];
// Staff accounts that can lead a team.
const MANAGER_ROLES = ['project_manager', 'bd_manager', 'hr', 'accountant', 'operations_manager'];
const STAFF_ROLES = ['admin', ...MANAGER_ROLES];
const ROLES = ['superadmin', ...STAFF_ROLES, ...PORTAL_ROLES];

// The Operations Manager runs the company alongside the Super Admin, with the same access.
// The one exception is the Super Admin's own account (see routes/users.js).
const FULL_ACCESS_ROLES = ['superadmin', 'operations_manager'];

const hasFullAccess = (user) => FULL_ACCESS_ROLES.includes(user?.role);
const isPortalRole = (role) => PORTAL_ROLES.includes(role);

module.exports = { ROLES, PORTAL_ROLES, MANAGER_ROLES, STAFF_ROLES, FULL_ACCESS_ROLES, hasFullAccess, isPortalRole };
