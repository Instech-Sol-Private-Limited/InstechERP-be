// Who does what in the Accounts department.
const { hasFullAccess } = require('../roles');
const { fail, finalSay, pick, route, same } = require('../hr/access');

const runsAccounts = (user) => hasFullAccess(user) || user?.role === 'accountant';
const accountsOnly = (req, res, next) => (runsAccounts(req.user) ? next() : next(fail(403, 'Only Accounts can do this.')));

// The person who gives the last word may not do it for their own money, except the Super Admin, who has nobody above.
const checkDecider = (user, employee) => {
  if (user.role !== 'superadmin' && same(user.employee, employee)) throw fail(403, 'Someone else has to decide about your own money.');
};

module.exports = { runsAccounts, accountsOnly, checkDecider, fail, finalSay, pick, route, same };
