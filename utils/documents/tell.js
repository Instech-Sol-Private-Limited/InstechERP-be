// Tells the others on a project that there is a new document.
const Project = require('../../models/Project');
const { tellUsers } = require('../notify');
const { same } = require('../hr/access');

async function tellProject(req, document, did) {
  const project = await Project.findById(document.record).select('name bd projectManagers').lean();
  if (!project) return;
  const people = [project.bd, ...project.projectManagers].filter((p) => p && !same(p, req.user));
  // A project manager does not hear about a document with prices, because they cannot open it.
  await tellUsers(req.companyOwnerId, document.prices ? people.filter((p) => same(p, project.bd)) : people, { title: `${req.user.name} ${did} "${document.name}"`, message: project.name, link: `/documents/${document._id}` });
}

module.exports = { tellProject };
