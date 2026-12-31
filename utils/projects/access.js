// Who does what on projects, and the part of a project that people without access to prices may see.
const Project = require('../../models/Project');
const User = require('../../models/User');
const { hasFullAccess } = require('../roles');
const { fail, finalSay, pick, route, same } = require('../hr/access');

// Project managers run the projects they were given. Admins, the Operations Manager and the Super Admin see all of them.
const runsProjects = (user) => hasFullAccess(user) || ['admin', 'project_manager'].includes(user?.role);
// BD follows the projects it won: a BD their own, the BD Manager all of them.
const followsProjects = (user) => runsProjects(user) || ['bd', 'bd_manager'].includes(user?.role);
const projectsOnly = (req, res, next) => (runsProjects(req.user) ? next() : next(fail(403, 'Only project managers can do this.')));
const seesPrices = (user) => hasFullAccess(user) || ['admin', 'accountant', 'bd', 'bd_manager'].includes(user?.role);

// A list of what may be shown, so a price added to the model later stays hidden by itself.
const SAFE_FIELDS = 'name description platform status clientName priority deadline startDate tags projectManagers deliveryStage healthStatus completionPercent operationalHours createdAt bd';

const companyMembers = (owner) => User.find({ $or: [{ _id: owner }, { companyOwner: owner }, { createdBy: owner }] }).distinct('_id');
const projectFilter = async (req) => ({ user: { $in: await companyMembers(req.companyOwnerId) }, ...(req.user.role === 'project_manager' && { projectManagers: req.user._id }), ...(req.user.role === 'bd' && { bd: req.user._id }) });

async function findProject(req, id = req.params.id) {
  const project = await Project.findOne({ _id: id, ...(await projectFilter(req)) }).select(SAFE_FIELDS).populate('projectManagers bd', 'name').lean();
  if (!project) throw fail(404, 'Project not found, or it is not yours.');
  return project;
}

const hidesPassword = (value) => /pass(word|code)?\s*[:=]\s*\S/i.test(String(value || ''));
const noPasswords = (...values) => {
  if (values.some(hidesPassword)) throw fail(400, 'Do not write passwords here, because everyone on the project can read this. Say who has them instead.');
};

module.exports = { SAFE_FIELDS, companyMembers, fail, finalSay, findProject, followsProjects, hidesPassword, noPasswords, pick, projectFilter, projectsOnly, route, runsProjects, same, seesPrices };
