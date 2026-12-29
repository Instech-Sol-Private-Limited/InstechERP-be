// Who works in the Development department: developers on the projects they are on, and whoever runs those projects.
const Project = require('../../models/Project');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectTask = require('../../models/ProjectTask');
const { fail, noPasswords, pick, projectFilter, route, runsProjects, same } = require('../projects/access');

const developmentOnly = (req, res, next) => (runsProjects(req.user) || req.user.role === 'developer' ? next() : next(fail(403, 'Only developers and project managers can open this.')));

// The projects someone was put on, or still has work on.
async function projectsWorkedOn(owner, employee) {
  const [assigned, working] = await Promise.all([
    ProjectAssignment.distinct('project', { owner, employee, status: { $ne: 'completed' } }),
    ProjectTask.distinct('project', { owner, assignee: employee, status: { $ne: 'done' } }),
  ]);
  return [...assigned, ...working];
}

// No client name and no prices: developers read this.
const FIELDS = 'name status deliveryStage projectManagers';
const myProjects = async (req) => Project.find(runsProjects(req.user) ? await projectFilter(req) : { _id: { $in: await projectsWorkedOn(req.companyOwnerId, req.user.employee) } }).select(FIELDS).sort('name').lean();

async function findMyProject(req, id) {
  const project = (await myProjects(req)).find((p) => same(p, id));
  if (!project) throw fail(404, 'Project not found, or you are not on it.');
  return project;
}

// Finds a record and checks that its project is one of theirs. Returns [record, project].
async function findOnProject(req, model, what, id = req.params.id) {
  const record = await model.findOne({ _id: id, owner: req.companyOwnerId });
  if (!record) throw fail(404, `${what} not found.`);
  return [record, await findMyProject(req, record.project)];
}

const checkLink = (link) => {
  if (link && !/^https?:\/\/\S+$/.test(link)) throw fail(400, 'A link starts with https://');
};
const slim = (p) => ({ _id: p._id, name: p.name, status: p.status });

module.exports = { checkLink, developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, projectsWorkedOn, route, runsProjects, same, slim };
