// The Project Management department: what needs attention, how full everyone is, and its figures.
const express = require('express');
const ChangeRequest = require('../../models/ChangeRequest');
const DeliveryTargets = require('../../models/DeliveryTargets');
const Employee = require('../../models/Employee');
const Project = require('../../models/Project');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectTask = require('../../models/ProjectTask');
const TimeLog = require('../../models/TimeLog');
const User = require('../../models/User');
const { protect } = require('../../middleware/auth');
const { fail, projectFilter, projectsOnly, route } = require('../../utils/projects/access');
const { FIGURES, deliveryFigures } = require('../../utils/projects/metrics');
const { notesToDo } = require('../../utils/projects/notes');
const { projectRows, slim } = require('../../utils/projects/rows');
const { projectsWaitingFor } = require('../../utils/projects/waiting');
const { linkTo, openTickets } = require('../../utils/support/tickets');
const { workload } = require('../../utils/projects/workload');
const { mayApprove } = require('../../utils/projects/timeLogs');
const { addDays, todayKey } = require('../../utils/calendar');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect, projectsOnly);

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

router.get('/overview', route(async (req) => {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const all = await projectRows(await projectFilter(req));
  const rows = all.filter((p) => p.status === 'active');
  const ids = rows.map((p) => p._id);
  const [logs, changes, waiting, notes, tickets] = await Promise.all([
    TimeLog.find({ owner, project: { $in: all.map((p) => p._id) }, status: { $in: ['submitted', 'pending'] } }).select('employee loggedBy').lean(),
    ChangeRequest.find({ project: { $in: ids }, status: 'approved' }).select('project title').lean(),
    projectsWaitingFor(req.user, owner),
    notesToDo(req, 'project_manager'),
    openTickets(owner, { project: { $in: all.map((p) => p._id) } }),
  ]);
  const toApprove = logs.filter((l) => mayApprove(req.user, l)).length;

  const items = [];
  const push = (title, detail, href, { late = false, day = null, first = false } = {}) => items.push({ title, detail, href, late, day, first });
  const page = (p, view) => `/delivery?tab=projects&open=${p._id}&view=${view}`;
  waiting.forEach((w) => push(`Scope change: ${w.title}`, w.by ? `Asked by ${w.by}, waiting for your answer` : 'Waiting for your answer', w.href));
  notes.forEach((n) => push(n.title, n.detail, n.href, n));
  tickets.filter((t) => t.clock.late || t.clock.soon || !t.assignee).forEach((t) => push(`Client ticket: ${t.title}`, `${t.project.name}${t.assignee ? '' : ', nobody has it yet'}. ${t.clock.what === 'answer' ? 'First answer due' : 'To be solved'} by`, linkTo(t), { late: t.clock.late, day: todayKey(t.clock.due) }));
  for (const p of rows) {
    if (p.review === 'waiting') push(p.projectManagers.length ? `Review the handover: ${p.name}` : `Choose a project manager: ${p.name}`, `${p.clientName || 'New client'}, from ${p.bd?.name || 'an admin'}`, page(p, 'overview'), { late: p.plan.review.sentOn <= addDays(today, -2), day: p.plan.review.sentOn, first: true });
    if (p.late) push(`${p.name} is past its deadline`, `${p.completionPercent}% done`, page(p, 'tasks'), { late: true, day: p.deadline });
    p.tasks.filter((t) => t.blocked).forEach((t) => push(`Blocked: ${t.title}`, `${p.name}. ${t.blocked}`, page(p, 'tasks')));
    const checks = p.tasks.filter((t) => t.status === 'review');
    if (checks.length) push(`${count(checks.length, 'task')} to check`, `${p.name}, handed in by ${[...new Set(checks.map((t) => t.assignee?.employeeName || 'someone'))].join(', ')}`, page(p, 'tasks'));
    if (p.overdue) push(`${count(p.overdue, 'task is', 'tasks are')} overdue`, p.name, page(p, 'tasks'), { late: true });
    if (p.plan) {
      p.plan.milestones.filter((m) => !m.doneOn && !p.delivered && m.due <= addDays(today, 3)).forEach((m) => push(`Milestone: ${m.title}`, p.name, page(p, 'plan'), { late: m.due < today, day: m.due }));
      p.plan.materials.filter((m) => !m.doneOn && m.due && m.due <= today).forEach((m) => push(`Ask the client for: ${m.title}`, p.name, page(p, 'brief'), { late: m.due < today, day: m.due }));
      if (p.delivered && !p.plan.acceptedOn) push(`${p.name} is delivered`, 'Ask the client to accept it, and for a rating', page(p, 'launch'));
      if (p.plan.supportUntil && p.plan.acceptedOn && p.plan.supportUntil <= addDays(today, 7)) push(`Support for ${p.name} ${p.plan.supportUntil < today ? 'has ended' : 'ends soon'}`, hasFullAccess(req.user) || req.user.role === 'admin' ? 'Set the project to completed when nothing is left' : 'Ask the client if anything is left', page(p, 'launch'), { day: p.plan.supportUntil });
    }
    if (p.updateDue) push(`Client update for ${p.name}`, p.lastUpdate ? 'The last one is more than a week old' : 'None sent yet', page(p, 'updates'), { day: p.lastUpdate });
  }
  changes.forEach((c) => { const p = rows.find((x) => String(x._id) === String(c.project)); push(`Ask the client about: ${c.title}`, `${p.name}, the change is approved`, page(p, 'changes')); });
  if (toApprove) push(`${count(toApprove, 'time log')} to approve`, 'Hours your team logged', '/dashboard/pm?tab=time');
  const unplanned = rows.filter((p) => !p.planned && !p.delivered);
  if (unplanned.length) push(`${count(unplanned.length, 'project has', 'projects have')} no plan yet`, unplanned.slice(0, 3).map((p) => p.name).join(', ') + (unplanned.length > 3 ? ` and ${unplanned.length - 3} more` : ''), unplanned.length === 1 ? page(unplanned[0], 'plan') : '/delivery?tab=projects&show=unplanned');

  const running = rows.filter((p) => !p.delivered);
  return {
    today,
    stats: {
      active: running.length,
      late: running.filter((p) => p.late).length,
      atRisk: running.filter((p) => p.healthStatus !== 'on_track').length,
      toCheck: rows.reduce((s, p) => s + p.tasks.filter((t) => t.status === 'review').length, 0),
      overdue: rows.reduce((s, p) => s + p.overdue, 0),
      inSupport: rows.length - running.length,
    },
    // The ones whose deadline comes first, without a deadline last.
    projects: running.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999')).slice(0, 8).map(slim),
    // New projects come first, because nobody works on them until they are reviewed.
    items: items.sort((a, b) => b.first - a.first || b.late - a.late),
  };
}));

// Project managers see their own team and whoever works on their projects.
router.get('/workload', route(async (req) => {
  const mine = await Project.find(await projectFilter(req)).distinct('_id');
  if (req.user.role !== 'project_manager') {
    const working = await Promise.all([ProjectAssignment.distinct('employee', { owner: req.companyOwnerId, status: 'active' }), ProjectTask.distinct('assignee', { owner: req.companyOwnerId, status: { $ne: 'done' } })]);
    const leads = await User.find({ companyOwner: req.companyOwnerId, role: 'project_manager' }).distinct('_id');
    return workload(req.companyOwnerId, { $or: [{ _id: { $in: working.flat().filter(Boolean) } }, { manager: { $in: leads } }] }, mine);
  }
  const assigned = await ProjectAssignment.distinct('employee', { project: { $in: mine }, status: 'active' });
  return workload(req.companyOwnerId, { $or: [{ _id: { $in: assigned } }, { manager: req.user._id }] }, mine);
}));

router.get('/figures', route(async (req) => {
  const [{ values, ...rest }, saved] = await Promise.all([deliveryFigures(req.companyOwnerId, await projectFilter(req)), DeliveryTargets.findOne({ owner: req.companyOwnerId }).lean()]);
  return {
    ...rest,
    canSetTargets: hasFullAccess(req.user),
    figures: FIGURES.map(({ target = null, ...f }) => {
      const [value, counted] = values[f.key];
      const goal = saved?.targets?.[f.key] ?? target;
      return { ...f, value, count: counted, target: goal, met: value === null || goal === null ? null : f.better === 'lower' ? value <= goal : value >= goal };
    }),
  };
}));

// The person being measured does not set the bar.
router.put('/targets', route(async (req) => {
  if (!hasFullAccess(req.user)) throw fail(403, 'Only the Operations Manager or the Super Admin can set these targets.');
  const targets = {};
  for (const { key, label, unit } of FIGURES) {
    const value = req.body[key];
    if (value === undefined || value === null || value === '') continue;
    const number = Number(value);
    const most = key === 'hoursUsed' ? 1000 : { '%': 100, 'of 5': 5 }[unit] || 1000;
    if (!Number.isFinite(number) || number < 0 || number > most) throw fail(400, `The target for ${label.toLowerCase()} is not possible.`);
    targets[key] = number;
  }
  await DeliveryTargets.findOneAndUpdate({ owner: req.companyOwnerId }, { targets }, { upsert: true });
  return null;
}));

// Who can be given work.
router.get('/people', route(async (req) => {
  const people = await Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName designation designationRef department').populate('designationRef', 'work').sort('employeeName').lean();
  return people.map(({ designationRef, ...p }) => ({ ...p, work: designationRef?.work || [] }));
}));

module.exports = router;
