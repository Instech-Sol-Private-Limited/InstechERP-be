// Who works in the Development department: developers on the projects they are on, and whoever runs those projects.
const Project = require('../../models/Project');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectTask = require('../../models/ProjectTask');
const { reaches } = require('./areas');
const { fail, noPasswords, pick, projectFilter, route, runsProjects, same } = require('../projects/access');

const developmentOnly = (req, res, next) => (runsProjects(req.user) || req.user.role === 'developer' ? next() : next(fail(403, 'Only developers and project managers can open this.')));

const NAMES = { reviews: 'code reviews', bugs: 'bugs', testing: 'testing', releases: 'releases', notes: 'technical notes' };
// What the designation allows. Reading needs `view`, and changing something needs `change`.
const area = (name, change = 'full') => (req, res, next) => {
  if (!reaches(req.user.access, name, 'view')) return next(fail(403, `Your designation does not include ${NAMES[name]}.`));
  if (req.method !== 'GET' && !reaches(req.user.access, name, change)) return next(fail(403, `Your designation can look at ${NAMES[name]}, but not change them.`));
  return next();
};
const can = (req, name, level = 'full') => reaches(req.user.access, name, level);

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

module.exports = { area, can, checkLink, developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, projectsWorkedOn, route, runsProjects, same, slim };
