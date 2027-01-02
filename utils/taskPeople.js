const Employee = require('../models/Employee');
const User = require('../models/User');
const { hasFullAccess } = require('./roles');

// Who somebody can hand a to-do: themselves first, then the logins of their own team. Full access reaches everybody.
async function peopleFor(req) {
  const owner = req.companyOwnerId;
  const own = { _id: req.user._id, name: req.user.name };
  const team = hasFullAccess(req.user)
    ? { $or: [{ _id: owner }, { companyOwner: owner }] }
    : { companyOwner: owner, employee: { $in: await Employee.find({ owner, manager: req.user._id, status: 'active' }).distinct('_id') } };
  const others = await User.find({ ...team, status: 'active', _id: { $ne: req.user._id } }).select('name').sort('name').lean();
  return [own, ...others];
}

module.exports = { peopleFor };
