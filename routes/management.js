// What managers report to the Operations Manager or the Super Admin, and ask each other.
const express = require('express');
const ManagerReport = require('../models/ManagerReport');
const Project = require('../models/Project');
const Task = require('../models/Task');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { addDays, isDateKey, todayKey } = require('../utils/calendar');
const { fail, route, same } = require('../utils/hr/access');
const { figuresFor } = require('../utils/management/figures');
const { KIND_NAMES, ROLE_NAMES, activeRoles, countFor, isLate, mayAnswer, receiversOf, takesPart, tell, visibleReports, waitsFor } = require('../utils/management/reports');
const { tellUsers } = require('../utils/notify');
const { findProject, followsProjects, noPasswords, projectFilter } = require('../utils/projects/access');
const { hasFullAccess } = require('../utils/roles');

const { ACROSS, KINDS, READ_ONLY, UP } = ManagerReport;
const ANSWER_DAYS = 2; // when nobody chose a date

const router = express.Router();
router.use(protect);
router.get('/count', route(async (req) => ({ waiting: await countFor(req.user, req.companyOwnerId) })));
router.use((req, res, next) => (takesPart(req.user) ? next() : next(fail(403, 'Only managers can open this.'))));

const inCompany = (owner) => ({ $or: [{ _id: owner }, { companyOwner: owner }], status: 'active' });
// Nobody writes to themselves or their own department, and reports only go up.
const mayWriteTo = (user) => [
  ...UP.filter((role) => user.role !== 'superadmin' && !(role === 'operations_manager' && user.role === role)),
  ...ACROSS.filter((role) => role !== user.role),
];
// Reading what a report is about does not open the project to somebody who could not see it before.
const opensProject = (user, project) => followsProjects(user) && (user.role !== 'project_manager' || project.projectManagers?.some((m) => same(m, user)));

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const [reports, roles, managers, projects, staff] = await Promise.all([
    ManagerReport.find(visibleReports(req.user, owner)).populate('by person replies.by doneBy', 'name').populate('project', 'name projectManagers').populate({ path: 'tasks', select: 'title status dueDate assignees', populate: { path: 'assignees', select: 'name' } }).sort('-createdAt').limit(300).lean(),
    activeRoles(owner),
    User.find({ companyOwner: owner, role: 'project_manager', status: 'active' }).select('name').sort('name').lean(),
    followsProjects(req.user) ? Project.find({ ...(await projectFilter(req)), status: 'active' }).select('name').sort('name').lean() : [],
    hasFullAccess(req.user) ? User.find(inCompany(owner)).select('name role').sort('name').lean() : [],
  ]);
  const today = todayKey();
  return {
    today,
    reports: reports.map(({ project, ...r }) => {
      const answers = mayAnswer(req.user, r, roles);
      return { ...r, project: project && { _id: project._id, name: project.name, opens: opensProject(req.user, project) }, late: isLate(r, today), mine: same(r.by, req.user), yours: waitsFor(req.user, r, roles), can: { answer: answers, task: answers && hasFullAccess(req.user), finish: r.status === 'open' && (answers || same(r.by, req.user)) } };
    }),
    receivers: mayWriteTo(req.user).map((role) => ({ role, name: ROLE_NAMES[role], up: UP.includes(role), empty: !roles.has(role) })),
    managers,
    projects,
    staff,
  };
}));

router.get('/figures', route(figuresFor));

router.post('/', route(async (req) => {
  const { to, kind } = req.body;
  if (!mayWriteTo(req.user).includes(to)) throw fail(400, 'Choose who it is for.');
  if (!KINDS[UP.includes(to) ? 'up' : 'across'].includes(kind)) throw fail(400, 'Choose what it is.');
  const text = String(req.body.text || '').trim();
  noPasswords(req.body.title, text);
  if (!text && kind !== 'update') throw fail(400, 'Write what it is about.');
  const project = req.body.project ? await findProject(req, req.body.project) : null;
  let person = null;
  if (to === 'project_manager' && req.body.person) {
    person = (await User.findOne({ _id: req.body.person, companyOwner: req.companyOwnerId, role: to, status: 'active' }).select('_id').lean())?._id;
    if (!person) throw fail(400, 'Choose a project manager from the list.');
  }
  const readOnly = READ_ONLY.includes(kind);
  const due = readOnly ? null : req.body.due || addDays(todayKey(), ANSWER_DAYS);
  if (due && (!isDateKey(due) || due < todayKey())) throw fail(400, 'Choose a date from today on.');
  const report = await ManagerReport.create({
    owner: req.companyOwnerId, by: req.user._id, byRole: req.user.role, to, person, kind, title: req.body.title, text, project: project?._id, due,
    figures: kind === 'update' && req.body.figures === true ? await figuresFor(req) : [],
    status: readOnly ? 'read' : 'open',
  });
  await tell(report, await receiversOf(report), `${KIND_NAMES[kind]} from ${req.user.name}: ${report.title}`, text, req.user);
  return { _id: report._id };
}, 201));

const find = async (req) => {
  const report = await ManagerReport.findOne({ $and: [visibleReports(req.user, req.companyOwnerId), { _id: req.params.id }] });
  if (!report) throw fail(404, 'This is not there any more, or it is not for you.');
  return { report, answers: mayAnswer(req.user, report, await activeRoles(req.companyOwnerId)) };
};
// Only if nobody answered it in the meantime.
const save = async (report, changes) => {
  const updated = await ManagerReport.findOneAndUpdate({ _id: report._id, status: report.status, waiting: report.waiting, updatedAt: report.updatedAt }, changes, { new: true, runValidators: true });
  if (!updated) throw fail(409, 'Somebody has just answered this. Refresh and look again.');
  return updated;
};
// An answer reaches whoever wrote it, or everybody on the other side when the writer adds something.
const othersOf = async (report, user) => (same(report.by, user) ? [...(await receiversOf(report)), ...report.replies.map((r) => r.by)] : [report.by]);

// `decision` answers a decision that was asked for, `done` finishes it. Anything else passes it to the other side.
router.post('/:id/reply', route(async (req) => {
  const { report, answers } = await find(req);
  const own = same(report.by, req.user);
  if (!own && !answers) throw fail(403, 'Only the people it is for can answer.');
  const text = String(req.body.text || '').trim();
  noPasswords(text);
  if (report.replies.length >= 100) throw fail(409, 'This conversation is full. Start a new one.');
  const decision = report.kind === 'decision' && answers && ['yes', 'no'].includes(req.body.decision) ? req.body.decision : null;
  if (!text && decision !== 'yes') throw fail(400, decision ? 'Say why, so they know what to change.' : 'Write your answer.');
  const readOnly = READ_ONLY.includes(report.kind);
  const done = !readOnly && (!!decision || req.body.done === true);
  const state = readOnly ? {} : done ? { status: 'done', doneBy: req.user._id, doneAt: new Date(), ...(decision && { decision }) } : { status: 'open', waiting: own ? 'to' : 'from', doneBy: null, doneAt: null, decision: null };
  const updated = await save(report, { $set: state, $push: { replies: { by: req.user._id, text, decision, at: new Date() } } });
  const what = decision ? (decision === 'yes' ? 'Yes' : 'No') : done ? 'Done' : 'Answer';
  await tell(updated, await othersOf(updated, req.user), `${what} from ${req.user.name}: ${report.title}`, text, req.user);
  return null;
}, 201));

router.post('/:id/done', route(async (req) => {
  const { report, answers } = await find(req);
  if (!answers && !same(report.by, req.user)) throw fail(403, 'Only the people it is between can finish it.');
  if (report.status !== 'open') throw fail(409, 'This is already done.');
  const updated = await save(report, { $set: { status: 'done', doneBy: req.user._id, doneAt: new Date() } });
  await tell(updated, await othersOf(updated, req.user), `Done: ${report.title}`, `Closed by ${req.user.name}.`, req.user);
  return null;
}));

// Hands somebody a task on the normal to-do list. They only see the task, not the report it came from.
router.post('/:id/task', route(async (req) => {
  const { report, answers } = await find(req);
  if (!answers || !hasFullAccess(req.user)) throw fail(403, 'Only the Operations Manager or the Super Admin can do this.');
  if (report.tasks.length >= 20) throw fail(409, 'This already has 20 tasks.');
  const title = String(req.body.title || '').trim();
  const details = String(req.body.details || '').trim();
  const dueDate = req.body.due || '';
  if (!title || title.length > 200) throw fail(400, 'Write what has to be done, in at most 200 characters.');
  if (details.length > 2000) throw fail(400, 'The details cannot be longer than 2000 characters.');
  if (dueDate && (!isDateKey(dueDate) || dueDate < todayKey())) throw fail(400, 'Choose a date from today on.');
  noPasswords(title, details);
  const person = await User.findOne({ _id: req.body.person, ...inCompany(req.companyOwnerId) }).select('_id').lean();
  if (!person) throw fail(400, 'Choose who should do it.');
  const task = await Task.create({ owner: req.companyOwnerId, title, details, assignees: [person._id], dueDate });
  await ManagerReport.updateOne({ _id: report._id }, { $push: { tasks: task._id } }, { timestamps: false });
  if (!same(person, req.user)) await tellUsers(req.companyOwnerId, [person._id], { title: `New task from ${req.user.name}: ${title}`, message: details, link: '/tasks' });
  return null;
}, 201));

module.exports = router;
