// A developer's own work: tasks, hours, and the brief of the projects they are on. No prices, and nobody else's hours.
const express = require('express');
const Project = require('../models/Project');
const ProjectAssignment = require('../models/ProjectAssignment');
const ProjectPlan = require('../models/ProjectPlan');
const ProjectTask = require('../models/ProjectTask');
const TimeLog = require('../models/TimeLog');
const { fail, noPasswords, route, same } = require('../utils/projects/access');
const { taskEvent } = require('../utils/projects/events');
const { COUNTED } = require('../utils/projects/metrics');
const { updateProgress } = require('../utils/projects/progress');
const { projectsWorkedOn } = require('../utils/development/access');
const { reaches } = require('../utils/development/areas');
const { checkReviewed } = require('../utils/development/reviews');
const { addDays, isDateKey, todayKey } = require('../utils/calendar');

const router = express.Router(); // routes/portal.js has checked who is signed in

const mine = (req) => ({ owner: req.companyOwnerId, employee: req.user.employee });
const PROJECT_FIELDS = 'name status priority deadline deliveryStage completionPercent projectManagers';
const LOG_DAYS = 14; // how far back hours can be added

const myProjects = (req) => projectsWorkedOn(req.companyOwnerId, req.user.employee);
const checkProject = async (req, id) => {
  if (!(await myProjects(req)).some((p) => same(p, id))) throw fail(404, 'You are not on this project.');
};

router.get('/', route(async (req) => {
  const today = todayKey();
  const [ids, assignments, logs] = await Promise.all([
    myProjects(req),
    ProjectAssignment.find(mine(req)).select('project roleTitle allocationPercent status').lean(),
    TimeLog.find(mine(req)).select('project task date hours taskTitle taskDetails status reviewNote').populate('project', 'name').sort('-date -createdAt').limit(50).lean(),
  ]);
  const [projects, tasks] = await Promise.all([
    Project.find({ _id: { $in: ids } }).select(PROJECT_FIELDS).populate('projectManagers', 'name').sort('deadline').lean(),
    ProjectTask.find({ owner: req.companyOwnerId, assignee: req.user.employee, $or: [{ status: { $ne: 'done' } }, { doneAt: { $gte: new Date(Date.now() - 14 * 86400000) } }] }).select('-createdBy -owner').populate('project', 'name status').sort('due').lean(),
  ]);
  const spent = await TimeLog.aggregate([{ $match: { ...mine(req), task: { $in: tasks.map((t) => t._id) }, status: COUNTED } }, { $group: { _id: '$task', hours: { $sum: '$hours' } } }]);
  const week = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  return {
    today,
    earliest: addDays(today, -LOG_DAYS),
    projects: projects.map((p) => {
      const a = assignments.find((x) => same(x.project, p._id) && x.status === 'active') || assignments.find((x) => same(x.project, p._id));
      return { ...p, role: a?.roleTitle || '', share: a?.allocationPercent ?? null };
    }),
    tasks: tasks.filter((t) => t.project).map((t) => ({ ...t, hours: spent.find((s) => same(s._id, t._id))?.hours || 0 })),
    logs,
    hoursThisWeek: logs.filter((l) => l.date.toISOString().slice(0, 10) >= week && l.status !== 'rejected').reduce((s, l) => s + l.hours, 0),
  };
}));

router.get('/projects/:id', route(async (req) => {
  await checkProject(req, req.params.id);
  const [project, plan] = await Promise.all([
    Project.findById(req.params.id).select(PROJECT_FIELDS).populate('projectManagers', 'name').lean(),
    ProjectPlan.findOne({ project: req.params.id }).select('brief milestones.title milestones.due milestones.doneOn materials.title materials.due materials.doneOn').lean(),
  ]);
  if (!project) throw fail(404, 'Project not found.');
  return { project, brief: plan?.brief || null, milestones: plan?.milestones || [], materials: plan?.materials || [] };
}));

// Start it, hand it in for a check, or say what it is waiting for.
router.patch('/tasks/:id', route(async (req) => {
  const task = await ProjectTask.findOne({ _id: req.params.id, owner: req.companyOwnerId, assignee: req.user.employee });
  if (!task) throw fail(404, 'This task is not yours any more.');
  if (task.status === 'done') throw fail(409, 'This task is finished. Ask your project manager to open it again.');
  const { status, blocked, link, estimateHours } = req.body;
  const before = { status: task.status, blocked: task.blocked };
  if (status !== undefined) {
    if (!['todo', 'in_progress', 'review'].includes(status)) throw fail(403, 'Your project manager checks the task and finishes it.');
    task.status = status;
    if (status === 'review') {
      if (before.status !== 'review' && reaches(req.user.access, 'reviews', 'full')) await checkReviewed(task); // only for people who can ask for one
      task.blocked = '';
    }
  }
  if (blocked !== undefined) task.blocked = String(blocked).trim();
  if (link !== undefined) {
    if (link && !/^https?:\/\/\S+$/.test(link)) throw fail(400, 'A link starts with https://');
    task.link = link;
  }
  // Their own estimate, as long as nobody has set one.
  if (estimateHours !== undefined && task.estimateHours === null) {
    if (!(Number(estimateHours) > 0)) throw fail(400, 'Enter the hours you expect.');
    task.estimateHours = Number(estimateHours);
  }
  noPasswords(task.blocked);
  await task.save();
  await updateProgress(task.project);
  const project = await Project.findById(task.project).select('name projectManagers').lean();
  if (task.blocked && !before.blocked) taskEvent('blocked', task, project, req.user);
  if (task.status === 'review' && before.status !== 'review') taskEvent('handed_in', task, project, req.user);
  return null;
}));

// ── Hours ───────────────────────────────────────────────────────────────────
async function readLog(req, existing) {
  const { project, task, date, hours, taskTitle, taskDetails } = req.body;
  if (!isDateKey(date) || date > todayKey() || (date < addDays(todayKey(), -LOG_DAYS) && existing?.date.toISOString().slice(0, 10) !== date)) throw fail(400, `Choose a day in the last ${LOG_DAYS} days.`);
  const amount = Number(hours);
  if (!(amount > 0) || amount > 24) throw fail(400, 'Enter between 0 and 24 hours.');
  const chosen = task ? await ProjectTask.findOne({ _id: task, owner: req.companyOwnerId, assignee: req.user.employee }).select('project title').lean() : null;
  if (task && !chosen) throw fail(404, 'This task is not yours any more.');
  const target = chosen?.project || project;
  if (!target) throw fail(400, 'Choose a project.');
  if (!same(target, existing?.project)) await checkProject(req, target);
  const title = String(taskTitle || '').trim() || chosen?.title;
  if (!title) throw fail(400, 'Say what you worked on.');
  noPasswords(title, taskDetails);
  const day = new Date(`${date}T00:00:00.000Z`);
  const others = await TimeLog.find({ ...mine(req), date: { $gte: day, $lt: new Date(day.getTime() + 86400000) }, status: { $ne: 'rejected' }, _id: { $ne: existing?._id } }).select('hours').lean();
  if (others.reduce((s, l) => s + l.hours, amount) > 24) throw fail(400, 'That is more than 24 hours on one day.');
  // Sent for approval again after every change.
  return { project: target, task: chosen?._id || null, date: day, hours: amount, taskTitle: title, taskDetails: String(taskDetails || '').trim(), status: 'submitted', reviewNote: '' };
}

router.post('/time', route(async (req) => {
  await TimeLog.create({ ...(await readLog(req)), ...mine(req), loggedBy: req.user._id });
  return null;
}, 201));

const findLog = async (req) => {
  const log = await TimeLog.findOne({ _id: req.params.id, ...mine(req) });
  if (!log) throw fail(404, 'Time log not found.');
  if (log.status === 'approved') throw fail(409, 'These hours are approved. Ask your project manager if something is wrong.');
  return log;
};

router.patch('/time/:id', route(async (req) => {
  const log = await findLog(req);
  await TimeLog.findOneAndUpdate({ _id: log._id, status: { $ne: 'approved' } }, await readLog(req, log), { runValidators: true });
  return null;
}));

router.delete('/time/:id', route(async (req) => {
  const log = await findLog(req);
  await TimeLog.findOneAndDelete({ _id: log._id, status: { $ne: 'approved' } });
  return null;
}));

module.exports = router;
