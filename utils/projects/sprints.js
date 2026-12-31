const Sprint = require('../../models/Sprint');
const { fail } = require('./access');

// A task goes into a sprint of its own project that is not over yet. Nothing takes it out again.
async function readSprint(project, id) {
  if (!id) return null;
  const sprint = await Sprint.findOne({ _id: id, project: project._id, status: { $ne: 'done' } }).select('_id').lean();
  if (!sprint) throw fail(404, 'This sprint is over, or it belongs to another project.');
  return sprint._id;
}

module.exports = { readSprint };
