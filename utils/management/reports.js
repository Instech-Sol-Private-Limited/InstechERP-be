// Who reads, answers and hears about what managers report (models/ManagerReport.js).
const ManagerReport = require('../../models/ManagerReport');
const User = require('../../models/User');
const { todayKey } = require('../calendar');
const { tellUsers } = require('../notify');
const { STAFF_ROLES, hasFullAccess } = require('../roles');
const { same } = require('../hr/access');

const PAGE = '/management';
const ROLE_NAMES = { operations_manager: 'Operations Manager', superadmin: 'Super Admin', hr: 'HR', accountant: 'Accounts', project_manager: 'Project managers', bd_manager: 'BD Manager', admin: 'Admin' };
const KIND_NAMES = { problem: 'Problem', decision: 'Decision needed', update: 'Update', request: 'Request', note: 'Note' };

const takesPart = (user) => user.role === 'superadmin' || STAFF_ROLES.includes(user.role);
const activeRoles = async (owner) => new Set(await User.find({ $or: [{ _id: owner }, { companyOwner: owner }], status: 'active' }).distinct('role'));

// The Super Admin reads everything. The Operations Manager reads everything but what was meant for the Super Admin alone.
function visibleReports(user, owner) {
  if (user.role === 'superadmin') return { owner };
  const own = [{ by: user._id }];
  if (user.role === 'operations_manager') return { owner, $or: [...own, { to: { $ne: 'superadmin' } }] };
  return { owner, $or: [...own, { to: user.role, person: { $in: [null, user._id] } }] };
}

const isLate = (report, today = todayKey()) => report.status === 'open' && !!report.due && report.due < today;

// Whose turn it is on the receiving side. Nothing gets stuck: without an Operations Manager, or once it is late, a
// report reaches the Super Admin; a department nobody works in is covered by the people with full access.
function receives(user, report, roles) {
  if (same(report.by, user)) return false;
  if (report.person ? same(report.person, user) : user.role === report.to) return true;
  if (report.to === 'operations_manager') return user.role === 'superadmin' && (!roles.has('operations_manager') || isLate(report));
  return report.to !== 'superadmin' && hasFullAccess(user) && !roles.has(report.to);
}
const waitsFor = (user, report, roles) => report.status === 'open' && (report.waiting === 'from' ? same(report.by, user) : receives(user, report, roles));
// Both run the company, so either may answer what they can read.
const mayAnswer = (user, report, roles) => !same(report.by, user) && (receives(user, report, roles) || hasFullAccess(user));

async function receiversOf(report) {
  if (report.person) return [report.person];
  const find = (role) => User.find({ $or: [{ _id: report.owner }, { companyOwner: report.owner }], role, status: 'active' }).distinct('_id');
  const people = await find(report.to);
  if (people.length) return people;
  return find(report.to === 'operations_manager' ? 'superadmin' : { $in: ['superadmin', 'operations_manager'] });
}

const tell = (report, people, title, message, user) => tellUsers(report.owner, people.filter((p) => p && !same(p, user)), { title, message, link: `${PAGE}?open=${report._id}` });

async function countFor(user, owner) {
  if (!takesPart(user)) return 0;
  const [roles, open] = await Promise.all([activeRoles(owner), ManagerReport.find({ ...visibleReports(user, owner), status: 'open' }).select('by to person status waiting due').lean()]);
  return open.filter((r) => waitsFor(user, r, roles)).length;
}

module.exports = { KIND_NAMES, PAGE, ROLE_NAMES, activeRoles, countFor, isLate, mayAnswer, receives, receiversOf, takesPart, tell, visibleReports, waitsFor };
