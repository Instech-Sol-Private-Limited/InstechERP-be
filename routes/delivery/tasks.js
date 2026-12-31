// The tasks of a project, for its managers. Developers use the portal (routes/portalWork.js).
const express = require('express');
const Employee = require('../../models/Employee');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const BugReport = require('../../models/BugReport');
const CodeReview = require('../../models/CodeReview');
const Release = require('../../models/Release');
const TimeLog = require('../../models/TimeLog');
const { protect } = require('../../middleware/auth');
const { fail, findProject, noPasswords, pick, projectsOnly, route, same } = require('../../utils/projects/access');
const { taskEvent } = require('../../utils/projects/events');
const { updateProgress } = require('../../utils/projects/progress');
const { readSprint } = require('../../utils/projects/sprints');

const router = express.Router();
router.use(protect, projectsOnly);

const FIELDS = ['title', 'details', 'kind', 'work', 'milestone', 'assignee', 'priority', 'estimateHours', 'due', 'status', 'blocked', 'link', 'sprint'];

async function readTask(req, project) {
  const values = pick(req.body, FIELDS);
  for (const key of ['work', 'milestone', 'assignee', 'estimateHours', 'due']) if (values[key] === '') values[key] = null;
  noPasswords(values.title, values.details, values.blocked);
  if (values.link && !/^https?:\/\/\S+$/.test(values.link)) throw fail(400, 'A link starts with https://');
  if (values.assignee && !(await Employee.exists({ _id: values.assignee, owner: req.companyOwnerId, status: 'active' }))) throw fail(404, 'Choose an active employee.');
  if (values.milestone && !(await ProjectPlan.exists({ project: project._id, 'milestones._id': values.milestone }))) throw fail(404, 'Milestone not found.');
  if (values.sprint !== undefined) values.sprint = await readSprint(project, values.sprint);
  return values;
}

const findTask = async (req) => {
  const task = await ProjectTask.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!task) throw fail(404, 'Task not found.');
  return { task, project: await findProject(req, task.project) };
};

router.post('/', route(async (req) => {
  const project = await findProject(req, req.body.project);
  const task = await ProjectTask.create({ ...(await readTask(req, project)), owner: req.companyOwnerId, project: project._id, createdBy: req.user._id });
  await updateProgress(project._id);
  if (task.assignee) taskEvent('assigned', task, project, req.user);
  return { _id: task._id };
}, 201));

router.patch('/:id', route(async (req) => {
  const { task, project } = await findTask(req);
  const before = { assignee: task.assignee, status: task.status, blocked: task.blocked };
  task.set(await readTask(req, project));
  await task.save();
  await updateProgress(project._id);
  if (task.assignee && !same(task.assignee, before.assignee)) taskEvent('assigned', task, project, req.user);
  if (task.blocked && !before.blocked) taskEvent('blocked', task, project, req.user);
  if (task.status !== before.status && ['review', 'done'].includes(task.status)) taskEvent(task.status === 'done' ? 'done' : 'handed_in', task, project, req.user);
  return null;
}));

// The check: it is good, or it goes back with a note that says what is missing.
router.post('/:id/check', route(async (req) => {
  const { task, project } = await findTask(req);
  if (task.status !== 'review') throw fail(409, 'This task is not waiting for a check.');
  const note = String(req.body.note || '').trim();
  const ok = req.body.ok === true;
  if (!ok && !note) throw fail(400, 'Say what has to change.');
  noPasswords(note);
  task.set(ok ? { status: 'done', checkNote: '' } : { status: 'in_progress', checkNote: note, returned: task.returned + 1 });
  await task.save();
  await updateProgress(project._id);
  taskEvent(ok ? 'done' : 'returned', task, project, req.user);
  return null;
}));

router.delete('/:id', route(async (req) => {
  const { task, project } = await findTask(req);
  await task.deleteOne();
  await TimeLog.updateMany({ task: task._id }, { task: null }); // the hours were still worked
  await Promise.all([BugReport.deleteOne({ task: task._id }), CodeReview.updateMany({ task: task._id }, { task: null }), Release.updateMany({ tasks: task._id }, { $pull: { tasks: task._id } })]);
  await updateProgress(project._id);
  return null;
}));

module.exports = router;
