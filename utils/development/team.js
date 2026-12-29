const Employee = require('../../models/Employee');
const ProjectAssignment = require('../../models/ProjectAssignment');
const User = require('../../models/User');
const { accessOf, reaches } = require('./areas');
const { same } = require('../projects/access');

// The developers a manager looks after: their own team and whoever is on their projects. Everyone else in charge sees all of them.
async function developersOf(req, projects) {
  const logins = await User.find({ companyOwner: req.companyOwnerId, role: 'developer', status: 'active' }).distinct('employee');
  const people = await Employee.find({ _id: { $in: logins }, owner: req.companyOwnerId, status: 'active' }).select('employeeName designation manager').sort('employeeName').lean();
  if (req.user.role !== 'project_manager') return people;
  const assigned = await ProjectAssignment.distinct('employee', { project: { $in: projects.map((p) => p._id) }, status: 'active' });
  return people.filter((p) => same(p.manager, req.user._id) || assigned.some((id) => same(id, p._id)));
}

// The active logins that may review code: whoever runs projects, and developers whose designation includes it.
async function reviewersIn(filter) {
  const users = await User.find({ ...filter, role: { $in: ['developer', 'project_manager', 'operations_manager', 'superadmin'] } }).select('name role employee').sort('role name').lean();
  const employees = await Employee.find({ _id: { $in: users.filter((u) => u.role === 'developer').map((u) => u.employee) } }).select('designation designationRef').populate('designationRef', 'role access').lean();
  return users.map((u) => {
    const employee = employees.find((e) => same(e, u.employee));
    return { _id: u._id, name: u.name, role: u.role, designation: employee?.designation || '', access: accessOf(u.role, employee?.designationRef) };
  }).filter((u) => reaches(u.access, 'reviews', 'full')).map(({ access, ...u }) => u);
}

module.exports = { reviewersIn, developersOf };
