// Scope changes that need the last word. Listed with the other approvals.
const ChangeRequest = require('../../models/ChangeRequest');
const { hasFullAccess } = require('../roles');

async function projectsWaitingFor(user, owner) {
  if (!hasFullAccess(user)) return [];
  const changes = await ChangeRequest.find({ owner, status: 'waiting' }).populate('project', 'name').populate('createdBy', 'name').sort('updatedAt').lean();
  return changes.filter((c) => c.project).map((c) => ({ _id: c._id, kind: 'change', title: `${c.project.name}: ${c.title}`, by: c.createdBy?.name || '', at: c.updatedAt, href: `/delivery?tab=projects&open=${c.project._id}&view=changes` }));
}

module.exports = { projectsWaitingFor };
