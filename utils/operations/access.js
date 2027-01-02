// Who does what in the Operations department.
const { hasFullAccess } = require('../roles');
const { fail, pick, route, same } = require('../hr/access');

const runsOperations = (user) => hasFullAccess(user) || user?.role === 'admin';
const operationsOnly = (req, res, next) => (runsOperations(req.user) ? next() : next(fail(403, 'Only Operations can do this.')));

module.exports = { runsOperations, operationsOnly, fail, pick, route, same };
