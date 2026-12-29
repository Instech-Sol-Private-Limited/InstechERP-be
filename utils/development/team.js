const Employee = require('../../models/Employee');
const ProjectAssignment = require('../../models/ProjectAssignment');
const User = require('../../models/User');
const { same } = require('../projects/access');

// The developers a manager looks after: their own team and whoever is on their projects. Everyone else in charge sees all of them.
async function developersOf(req, projects) {
  const logins = await User.find({ companyOwner: req.companyOwnerId, role: 'developer', status: 'active' }).distinct('employee');
  const people = await Employee.find({ _id: { $in: logins }, owner: req.companyOwnerId, status: 'active' }).select('employeeName designation manager').sort('employeeName').lean();
  if (req.user.role !== 'project_manager') return people;
  const assigned = await ProjectAssignment.distinct('employee', { project: { $in: projects.map((p) => p._id) }, status: 'active' });
  return people.filter((p) => same(p.manager, req.user._id) || assigned.some((id) => same(id, p._id)));
}

module.exports = { developersOf };
