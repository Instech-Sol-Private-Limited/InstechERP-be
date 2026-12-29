// Releases that need a yes from whoever runs the project. Listed with the other approvals.
const Release = require('../../models/Release');
const { projectFilter, runsProjects } = require('../projects/access');
const Project = require('../../models/Project');

async function developmentWaitingFor(user, owner) {
  if (!runsProjects(user)) return [];
  const projects = await Project.find(await projectFilter({ user, companyOwnerId: owner })).distinct('_id');
  const rows = await Release.find({ project: { $in: projects }, status: 'waiting' }).populate('project', 'name').populate('preparedBy', 'name').sort('updatedAt').lean();
  return rows.map((r) => ({ _id: r._id, kind: 'release', title: `${r.project.name}: release ${r.version}`, by: r.preparedBy?.name || '', at: r.updatedAt, href: `/development?tab=releases&open=${r._id}` }));
}

module.exports = { developmentWaitingFor };
