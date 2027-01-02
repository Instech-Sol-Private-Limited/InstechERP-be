// Bugs: reported by anyone on the project, planned by its manager, fixed as a normal task, and tested again by somebody else.
const express = require('express');
const BugReport = require('../../models/BugReport');
const Employee = require('../../models/Employee');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectTask = require('../../models/ProjectTask');
const SupportTicket = require('../../models/SupportTicket');
const TestRun = require('../../models/TestRun');
const { protect } = require('../../middleware/auth');
const { area, can, checkLink, developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, route, runsProjects, same, slim } = require('../../utils/development/access');
const { bugEvent } = require('../../utils/development/events');
const { taskEvent } = require('../../utils/projects/events');
const { ticketFilter } = require('../../utils/support/tickets');
const { updateProgress } = require('../../utils/projects/progress');
const { todayKey } = require('../../utils/calendar');

const router = express.Router();
router.use(protect, developmentOnly, area('bugs', 'view'));

const REPORT = ['severity', 'steps', 'expected', 'actual', 'where', 'foundBy'];
const PLAN = ['assignee', 'due', 'priority'];
const PRIORITY = { critical: 'urgent', major: 'high', minor: 'medium', trivial: 'low' }; // until a manager decides

router.get('/', route(async (req) => {
  const projects = await myProjects(req);
  const ids = projects.map((p) => p._id);
  const manages = runsProjects(req.user);
  const [tasks, assigned, people] = await Promise.all([
    ProjectTask.find({ project: { $in: ids }, kind: 'bug', $or: [{ status: { $ne: 'done' } }, { doneAt: { $gte: new Date(Date.now() - 90 * 86400000) } }] }).populate('project', 'name').populate('assignee', 'employeeName').populate('createdBy', 'name').sort('-createdAt').lean(),
    manages ? ProjectAssignment.find({ project: { $in: ids }, status: 'active' }).select('project employee').lean() : [],
    manages ? Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName designation designationRef').populate('designationRef', 'role access.bugs').sort('employeeName').lean() : [],
  ]);
  const reports = await BugReport.find({ task: { $in: tasks.map((t) => t._id) } }).populate('reportedBy retests.by', 'name').lean();
  return {
    today: todayKey(),
    manages,
    canFix: can(req, 'bugs'),
    projects: projects.filter((p) => p.status !== 'cancelled').map(slim),
    // Whoever fixes bugs according to their designation is offered first.
    people: people.map(({ designationRef: d, ...p }) => ({ ...p, fixes: d?.role === 'developer' && d.access?.bugs === 'full', projects: assigned.filter((a) => same(a.employee, p)).map((a) => a.project) })),
    bugs: tasks.map((t) => {
      const report = reports.find((r) => same(r.task, t._id));
      const fixesIt = same(t.assignee, req.user.employee);
      const { _id, title, project, assignee, due, priority, status, link, blocked, returned, checkNote, createdAt, doneAt } = t;
      const last = report?.retests[report.retests.length - 1];
      return {
        ...pick(report, REPORT), cause: report?.cause || '', retests: report?.retests || [], reportedBy: report?.reportedBy || t.createdBy,
        _id, title, details: t.details, project, assignee, due, priority, status, link, blocked, returned, checkNote, createdAt, doneAt,
        mine: fixesIt,
        // Tested since it was handed in.
        passed: status === 'review' && !!last?.ok && last.at >= t.submittedAt,
        canEdit: status !== 'done' && (manages || same(report?.reportedBy, req.user._id)),
        canTake: status !== 'done' && !assignee && !manages && !!req.user.employee && can(req, 'bugs'),
        canRetest: status === 'review' && !fixesIt,
        canExplain: fixesIt,
      };
    }),
  };
}));

async function readPlan(req) {
  const values = pick(req.body, PLAN);
  for (const key of ['assignee', 'due']) if (values[key] === '') values[key] = null;
  if (values.assignee && !(await Employee.exists({ _id: values.assignee, owner: req.companyOwnerId, status: 'active' }))) throw fail(404, 'Choose an active employee.');
  return values;
}
const checkText = (body) => noPasswords(body.title, body.steps, body.expected, body.actual, body.where, body.cause);

router.post('/', route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  checkText(req.body);
  checkLink(req.body.link);
  const manages = runsProjects(req.user);
  const report = new BugReport({ ...pick(req.body, REPORT), owner: req.companyOwnerId, project: project._id, reportedBy: req.user._id });
  const plan = manages ? await readPlan(req) : { assignee: req.body.take === true && can(req, 'bugs') ? req.user.employee : null };
  // A test that failed remembers its bug.
  const run = req.body.run ? await TestRun.findOne({ _id: req.body.run, project: project._id }) : null;
  const result = run?.results.id(req.body.result);
  if (req.body.run && !result) throw fail(404, 'Test not found.');
  if (result?.bug) throw fail(409, 'This test already has a bug.');
  // So does the ticket of a client.
  const ticket = req.body.ticket ? await SupportTicket.findOne({ $and: [{ _id: req.body.ticket, project: project._id }, await ticketFilter(req)] }) : null;
  if (req.body.ticket && !ticket) throw fail(404, 'Ticket not found.');
  if (ticket?.bug) throw fail(409, 'This ticket already has a bug.');
  const task = new ProjectTask({ ...pick(req.body, ['title', 'link']), ...plan, priority: plan.priority || PRIORITY[report.severity], kind: 'bug', owner: req.companyOwnerId, project: project._id, createdBy: req.user._id, details: String(req.body.actual || '') });
  report.task = task._id;
  await report.validate();
  await task.save();
  await report.save();
  if (result) {
    result.set({ bug: task._id, result: 'fail', by: req.user._id });
    await run.save();
  }
  if (ticket) await SupportTicket.updateOne({ _id: ticket._id }, { bug: task._id });
  await updateProgress(project._id);
  bugEvent('reported', report, task, project, req.user);
  if (task.assignee && !same(task.assignee, req.user.employee)) taskEvent('assigned', task, project, req.user);
  return { _id: task._id };
}, 201));

async function findBug(req) {
  const [task, project] = await findOnProject(req, ProjectTask, 'Bug');
  if (task.kind !== 'bug') throw fail(404, 'Bug not found.');
  // A bug that was added as a plain task gets its report the first time somebody writes in it.
  const report = (await BugReport.findOne({ task: task._id })) || new BugReport({ owner: task.owner, project: task.project, task: task._id, severity: 'minor', actual: task.details.slice(0, 1000), reportedBy: task.createdBy });
  return { task, project, report };
}

router.patch('/:id', route(async (req) => {
  const { task, project, report } = await findBug(req);
  if (task.status === 'done') throw fail(409, 'This bug is closed.');
  const manages = runsProjects(req.user);
  if (!manages && !same(report.reportedBy, req.user._id)) throw fail(403, 'Only whoever reported it, or the project manager, can change this.');
  checkText(req.body);
  const before = task.assignee;
  report.set(pick(req.body, REPORT));
  task.set({ ...pick(req.body, ['title']), ...(manages && (await readPlan(req))) });
  if (req.body.actual !== undefined) task.details = String(req.body.actual);
  await report.validate();
  await task.save();
  await report.save();
  if (task.assignee && !same(task.assignee, before)) taskEvent('assigned', task, project, req.user);
  return null;
}));

router.post('/:id/take', route(async (req) => {
  await findBug(req);
  if (!can(req, 'bugs')) throw fail(403, 'Your designation reports and tests bugs. Somebody else fixes them.');
  if (runsProjects(req.user) || !req.user.employee) throw fail(403, 'Choose who fixes it instead.');
  const taken = await ProjectTask.findOneAndUpdate({ _id: req.params.id, assignee: null, status: { $ne: 'done' } }, { assignee: req.user.employee });
  if (!taken) throw fail(409, 'Somebody else already has this bug.');
  return null;
}));

// Whoever fixed it writes down why it happened, also after it is closed.
router.put('/:id/cause', route(async (req) => {
  const { task, report } = await findBug(req);
  if (!same(task.assignee, req.user.employee) && !runsProjects(req.user)) throw fail(403, 'Whoever fixes the bug writes this.');
  checkText(req.body);
  report.cause = String(req.body.cause || '');
  await report.save();
  return null;
}));

// Tested again after the fix. A no sends it back. A yes from a manager closes it; anyone else's yes tells the manager it can be closed.
router.post('/:id/retest', route(async (req) => {
  const { task, project, report } = await findBug(req);
  if (task.status !== 'review') throw fail(409, 'This bug is not ready to test yet.');
  if (same(task.assignee, req.user.employee)) throw fail(403, 'Somebody else has to test your fix.');
  const ok = req.body.ok === true;
  const note = String(req.body.note || '').trim();
  if (!ok && !note) throw fail(400, 'Say what still goes wrong.');
  noPasswords(note);
  report.retests.push({ ok, note, by: req.user._id, at: new Date() });
  await report.save();
  if (!ok) task.set({ status: 'in_progress', checkNote: note, returned: task.returned + 1 });
  else if (runsProjects(req.user)) task.set({ status: 'done', checkNote: '' });
  await task.save();
  await updateProgress(project._id);
  bugEvent(ok ? 'passed' : 'failed', report, task, project, req.user, note);
  if (!ok) taskEvent('returned', task, project, req.user);
  else if (task.status === 'done') taskEvent('done', task, project, req.user);
  return { closed: task.status === 'done' };
}));

module.exports = router;
