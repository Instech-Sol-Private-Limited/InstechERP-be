// The scrum board: the tasks of the projects somebody works on or runs, and the sprints they are planned in.
const express = require('express');
const Employee = require('../../models/Employee');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const Sprint = require('../../models/Sprint');
const TimeLog = require('../../models/TimeLog');
const { protect } = require('../../middleware/auth');
const { can, checkLink, developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, route, runsProjects, same } = require('../../utils/development/access');
const { checkReviewed } = require('../../utils/development/reviews');
const { taskEvent } = require('../../utils/projects/events');
const { COUNTED } = require('../../utils/projects/metrics');
const { inOrder, rankBetween } = require('../../utils/projects/order');
const { planFor, updateProgress } = require('../../utils/projects/progress');
const { readSprint } = require('../../utils/projects/sprints');
const { todayKey } = require('../../utils/calendar');

const router = express.Router();
router.use(protect, developmentOnly);

const managersOnly = (req, res, next) => (runsProjects(req.user) ? next() : next(fail(403, 'Your project manager plans the sprints.')));
const DONE_DAYS = 14; // how long finished work stays on the board
const LIMITED = ['in_progress', 'review'];

router.get('/', route(async (req) => {
  const manages = runsProjects(req.user);
  const me = req.user.employee || null;
  const projects = (await myProjects(req)).filter((p) => p.status === 'active');
  const ids = projects.map((p) => p._id);
  const [plans, sprints, team] = await Promise.all([
    ProjectPlan.find({ project: { $in: ids } }).select('project limits milestones._id milestones.title').lean(),
    Sprint.find({ project: { $in: ids } }).select('-owner -createdBy').sort('startOn createdAt').lean(),
    manages ? ProjectAssignment.find({ project: { $in: ids }, status: 'active' }).select('project employee').lean() : [],
  ]);
  const running = sprints.filter((s) => s.status === 'active').map((s) => s._id);
  const tasks = await ProjectTask.find({ project: { $in: ids }, $or: [{ status: { $ne: 'done' } }, { doneAt: { $gte: new Date(Date.now() - DONE_DAYS * 86400000) } }, { sprint: { $in: running } }] })
    .select('-owner -createdBy').populate('assignee', 'employeeName').lean();
  // Developers see how many hours went into their own tasks, not into those of others.
  const counted = tasks.filter((t) => manages || same(t.assignee, me)).map((t) => t._id);
  const hours = Object.fromEntries((await TimeLog.aggregate([{ $match: { task: { $in: counted }, status: COUNTED } }, { $group: { _id: '$task', hours: { $sum: '$hours' } } }])).map((l) => [l._id, l.hours]));
  return {
    today: todayKey(),
    manages,
    projects: projects.map((p) => {
      const plan = plans.find((x) => same(x.project, p));
      return { _id: p._id, name: p.name, limits: plan?.limits || {}, milestones: plan?.milestones || [], team: team.filter((a) => same(a.project, p)).map((a) => a.employee) };
    }),
    sprints,
    tasks: tasks.sort(inOrder).map((t) => {
      const mine = same(t.assignee, me);
      return {
        ...t,
        hours: hours[t._id] || 0,
        doneOn: t.doneAt ? todayKey(t.doneAt) : null,
        mine,
        canMove: manages || (mine && t.status !== 'done'),
        // Work of the running sprint that nobody has yet can be picked up by the team.
        canTake: !manages && !!me && !t.assignee && t.status !== 'done' && running.some((id) => same(id, t.sprint)) && (t.kind !== 'bug' || can(req, 'bugs')),
      };
    }),
  };
}));

// Dropping a card: another column, another place in the column, another sprint or somebody else.
router.post('/tasks/:id/move', route(async (req) => {
  let [task, project] = await findOnProject(req, ProjectTask, 'Task');
  const manages = runsProjects(req.user);
  const me = req.user.employee;
  const { from, status = task.status, above, below, link } = req.body;
  const note = String(req.body.note || '').trim();
  if (!ProjectTask.STATUSES.includes(status)) throw fail(400, 'Choose where it goes.');
  if (from !== undefined && from !== task.status) throw fail(409, 'Somebody else has just moved this task. Look again.');
  noPasswords(note);
  checkLink(link);
  const before = { status: task.status, assignee: task.assignee };
  const moves = status !== before.status;

  if (manages) {
    if (req.body.sprint !== undefined) task.sprint = await readSprint(project, req.body.sprint);
    if (req.body.assignee !== undefined) {
      const assignee = req.body.assignee || null;
      if (assignee && !(await Employee.exists({ _id: assignee, owner: req.companyOwnerId, status: 'active' }))) throw fail(404, 'Choose an active employee.');
      task.assignee = assignee;
    }
    // A task that was handed in only goes back with a word about what is missing.
    if (before.status === 'review' && status === 'in_progress') {
      if (!note) throw fail(400, 'Say what has to change.');
      task.set({ checkNote: note, returned: task.returned + 1 });
    }
    if (status === 'done') task.checkNote = '';
  } else {
    if (req.body.sprint !== undefined || req.body.assignee !== undefined) throw fail(403, 'Your project manager plans the sprints and gives out the tasks.');
    if (before.status === 'done') throw fail(409, 'This task is finished. Ask your project manager to open it again.');
    if (status === 'done') throw fail(403, 'Your project manager checks the task and finishes it.');
    if (!task.assignee && moves && me) {
      if (task.kind === 'bug' && !can(req, 'bugs')) throw fail(403, 'Your designation reports and tests bugs. Somebody else fixes them.');
      if (!task.sprint || !(await Sprint.exists({ _id: task.sprint, status: 'active' }))) throw fail(403, 'Only tasks of the running sprint can be picked up. Ask your project manager for this one.');
      if (status !== 'in_progress') throw fail(400, 'Start the task first.');
      task = await ProjectTask.findOneAndUpdate({ _id: task._id, assignee: null, status: before.status }, { assignee: me }, { new: true });
      if (!task) throw fail(409, 'Somebody else already has this task.');
    }
    if (!same(task.assignee, me)) throw fail(403, 'You can only move your own tasks.');
    if (moves && status === 'review' && can(req, 'reviews')) await checkReviewed(task);
  }
  if (moves && status === 'review') task.blocked = '';
  if (link !== undefined) task.link = link;
  task.status = status;
  const rank = await rankBetween(req.companyOwnerId, above, below);
  if (rank !== null) task.rank = rank;
  await task.save();
  if (!moves && same(task.assignee, before.assignee)) return null;
  await updateProgress(project._id);
  if (manages && task.assignee && !same(task.assignee, before.assignee)) taskEvent('assigned', task, project, req.user);
  if (moves && status === 'review') taskEvent('handed_in', task, project, req.user);
  if (moves && status === 'done') taskEvent('done', task, project, req.user);
  if (before.status === 'review' && status === 'in_progress' && manages) taskEvent('returned', task, project, req.user);
  return null;
}));

// How many cards a column should hold at most. More is possible; the board only says so.
router.put('/limits', managersOnly, route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  const { status } = req.body;
  if (!LIMITED.includes(status)) throw fail(400, 'This column has no limit.');
  const limit = req.body.limit === null || req.body.limit === '' ? null : Number(req.body.limit);
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 99)) throw fail(400, 'Enter a whole number from 1 to 99.');
  await planFor(req.companyOwnerId, project._id);
  await ProjectPlan.updateOne({ project: project._id }, { [`limits.${status}`]: limit });
  return null;
}));

// ── Sprints ─────────────────────────────────────────────────────────────────
const FIELDS = ['name', 'goal', 'startOn', 'endOn'];

router.post('/sprints', managersOnly, route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  noPasswords(req.body.name, req.body.goal);
  const sprint = await Sprint.create({ ...pick(req.body, FIELDS), owner: req.companyOwnerId, project: project._id, createdBy: req.user._id });
  return { _id: sprint._id };
}, 201));

const findSprint = async (req) => {
  const [sprint] = await findOnProject(req, Sprint, 'Sprint');
  if (sprint.status === 'done') throw fail(409, 'This sprint is over.');
  return sprint;
};

router.patch('/sprints/:id', managersOnly, route(async (req) => {
  const sprint = await findSprint(req);
  noPasswords(req.body.name, req.body.goal);
  sprint.set(pick(req.body, FIELDS));
  await sprint.save();
  return null;
}));

router.post('/sprints/:id/start', managersOnly, route(async (req) => {
  const sprint = await findSprint(req);
  const today = todayKey();
  if (sprint.status === 'active') throw fail(409, 'This sprint is already running.');
  if (await Sprint.exists({ project: sprint.project, status: 'active' })) throw fail(409, 'This project already has a running sprint. Finish that one first.');
  if (!(await ProjectTask.exists({ sprint: sprint._id }))) throw fail(409, 'Put some tasks into the sprint first.');
  if (sprint.endOn < today) throw fail(409, 'The end of this sprint has passed. Change its dates first.');
  sprint.set({ status: 'active', startOn: today });
  await sprint.save();
  return null;
}));

// What is not done moves to the next sprint (`to`), or back to the list.
router.post('/sprints/:id/finish', managersOnly, route(async (req) => {
  const sprint = await findSprint(req);
  if (sprint.status !== 'active') throw fail(409, 'This sprint has not started yet.');
  const to = await readSprint({ _id: sprint.project }, req.body.to);
  if (same(to, sprint)) throw fail(400, 'Choose another sprint.');
  const [tasks, done] = await Promise.all([ProjectTask.countDocuments({ sprint: sprint._id }), ProjectTask.countDocuments({ sprint: sprint._id, status: 'done' })]);
  sprint.set({ status: 'done', finishedOn: todayKey(), result: { tasks, done } });
  await sprint.save();
  await ProjectTask.updateMany({ sprint: sprint._id, status: { $ne: 'done' } }, { sprint: to });
  return null;
}));

router.delete('/sprints/:id', managersOnly, route(async (req) => {
  const sprint = await findSprint(req);
  if (sprint.status === 'active') throw fail(409, 'This sprint is running. Finish it instead.');
  await ProjectTask.updateMany({ sprint: sprint._id }, { sprint: null });
  await sprint.deleteOne();
  return null;
}));

module.exports = router;
