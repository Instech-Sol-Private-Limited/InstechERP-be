// One project: its brief, plan, client updates, launch and handover.
const express = require('express');
const ChangeRequest = require('../../models/ChangeRequest');
const Project = require('../../models/Project');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const ProjectUpdate = require('../../models/ProjectUpdate');
const TimeLog = require('../../models/TimeLog');
const { protect } = require('../../middleware/auth');
const { fail, findProject, noPasswords, pick, projectFilter, projectsOnly, route, seesPrices } = require('../../utils/projects/access');
const { projectNews } = require('../../utils/projects/events');
const { COUNTED } = require('../../utils/projects/metrics');
const { PLANS, checklistFor, choices, datedPlan } = require('../../utils/projects/plans');
const { FINISHED, checkReady, keyOf, noteStage, planFor, updateProgress } = require('../../utils/projects/progress');
const { projectRows, slim } = require('../../utils/projects/rows');
const { projectChanged } = require('../../utils/recordEvents');
const { announceReady } = require('../../utils/bd/stages');
const PaymentStage = require('../../models/PaymentStage');
const { addDays, isDateKey, todayKey } = require('../../utils/calendar');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect, projectsOnly);

router.get('/', route(async (req) => (await projectRows(await projectFilter(req))).map(slim)));

router.get('/:id', route(async (req) => {
  const project = await findProject(req);
  const plan = await planFor(req.companyOwnerId, project._id);
  await plan.populate('agreedBy milestones.doneBy materials.doneBy checklist.doneBy', 'name');
  const [tasks, changes, updates, team, hours, others] = await Promise.all([
    ProjectTask.find({ project: project._id }).populate('assignee', 'employeeName designation').sort('due createdAt').lean(),
    ChangeRequest.find({ project: project._id }).populate('createdBy decidedBy answeredBy', 'name').sort('-createdAt').lean(),
    ProjectUpdate.find({ project: project._id }).populate('by', 'name').sort('-day -createdAt').limit(60).lean(),
    ProjectAssignment.find({ project: project._id, status: 'active' }).select('employee roleTitle').populate('employee', 'employeeName status').lean(),
    TimeLog.aggregate([{ $match: { project: project._id, status: COUNTED } }, { $group: { _id: '$task', hours: { $sum: '$hours' } } }]),
    ProjectPlan.find({ owner: req.companyOwnerId, 'milestones.0': { $exists: true }, project: { $in: await Project.find({ ...(await projectFilter(req)), _id: { $ne: project._id } }).distinct('_id') } }).select('project').populate('project', 'name').lean(),
  ]);
  const loggedOn = Object.fromEntries(hours.map((h) => [String(h._id), h.hours]));
  const prices = seesPrices(req.user);
  const paid = await PaymentStage.find({ project: project._id, milestone: { $ne: null } }).distinct('milestone');
  return {
    today: todayKey(),
    project: { ...project, deadline: keyOf(project.deadline), startDate: keyOf(project.startDate) },
    plan,
    paymentWaits: paid, // which milestones the client pays for; never how much
    tasks: tasks.map((t) => ({ ...t, hours: loggedOn[t._id] || 0 })),
    changes: changes.map(({ price, currency, ...c }) => ({ ...c, ...(prices && { price, currency }), canDecide: c.status === 'waiting' && hasFullAccess(req.user) })),
    updates,
    team: team.filter((a) => a.employee?.status === 'active').map((a) => ({ _id: a.employee._id, name: a.employee.employeeName, role: a.roleTitle })),
    hours: hours.reduce((s, h) => s + h.hours, 0),
    seesPrices: prices,
    starters: { standard: choices, projects: others.filter((o) => o.project).map((o) => ({ key: o.project._id, label: o.project.name })) },
  };
}));

// Stage and health. The price, the deadline and the status stay with whoever manages the contract.
router.patch('/:id', route(async (req) => {
  const before = await findProject(req);
  const changes = pick(req.body, ['deliveryStage', 'healthStatus']);
  if (FINISHED.includes(changes.deliveryStage) && !FINISHED.includes(before.deliveryStage)) await checkReady(req.companyOwnerId, before._id);
  const project = await Project.findByIdAndUpdate(before._id, changes, { new: true, runValidators: true });
  await noteStage(req.companyOwnerId, before, project);
  projectChanged(before, project, { owner: req.companyOwnerId, actor: req.user._id });
  if (FINISHED.includes(project.deliveryStage) && !FINISHED.includes(before.deliveryStage)) projectNews('project.delivered', project, req.companyOwnerId, req.user, 'launch');
  return null;
}));

// ── Brief ───────────────────────────────────────────────────────────────────
const lines = (list) => (Array.isArray(list) ? list : []).map((l) => String(l).trim()).filter(Boolean).slice(0, 60);

router.put('/:id/brief', route(async (req) => {
  const project = await findProject(req);
  const plan = await planFor(req.companyOwnerId, project._id);
  const brief = pick(req.body, ['overview', 'design', 'notes', 'technology', 'website', 'channel', 'access', 'lockDate', 'links']);
  noPasswords(...Object.values(brief).filter((v) => typeof v === 'string'));
  if (brief.lockDate === '') brief.lockDate = null;
  if (!plan.agreedOn) {
    for (const key of ['included', 'excluded']) if (req.body[key] !== undefined) brief[key] = lines(req.body[key]);
  }
  Object.entries(brief).forEach(([k, v]) => plan.set(`brief.${k}`, v));
  await plan.save();
  return null;
}));

// From here on the lists only grow through change requests. Opening the brief again needs the Operations Manager.
router.post('/:id/brief/agree', route(async (req) => {
  const project = await findProject(req);
  const plan = await planFor(req.companyOwnerId, project._id);
  if (plan.agreedOn) throw fail(409, 'The brief is already agreed.');
  if (!plan.brief.overview || !plan.brief.included.length) throw fail(400, 'Write the overview and what is included first.');
  plan.set({ agreedOn: todayKey(), agreedBy: req.user._id });
  await plan.save();
  projectNews('brief.agreed', project, req.companyOwnerId, req.user, 'brief');
  return null;
}));

router.post('/:id/brief/reopen', route(async (req) => {
  if (!hasFullAccess(req.user)) throw fail(403, 'Only the Operations Manager or the Super Admin can open an agreed brief. Use a change request instead.');
  const project = await findProject(req);
  await ProjectPlan.updateOne({ project: project._id }, { agreedOn: null, agreedBy: null });
  return null;
}));

// ── Starting a plan ─────────────────────────────────────────────────────────
// `from` is website, store, app, or another project to copy.
router.post('/:id/plan/start', route(async (req) => {
  const project = await findProject(req);
  const { from, start, end } = req.body;
  if (!isDateKey(start) || !isDateKey(end)) throw fail(400, 'Choose when the work starts and ends.');
  if (end < start) throw fail(400, 'The end cannot be before the start.');
  const plan = await planFor(req.companyOwnerId, project._id);
  if (plan.milestones.some((m) => !m.fromSale)) throw fail(409, 'This project already has a plan.');

  let milestones;
  let checklist;
  if (Object.hasOwn(PLANS, String(from))) {
    milestones = datedPlan(from, start, end).map((m) => ({ ...m, tasks: m.tasks.map(([title, work = null]) => ({ title, work })) }));
    checklist = checklistFor(from);
  } else {
    const source = await findProject(req, from);
    const [old, tasks] = await Promise.all([planFor(req.companyOwnerId, source._id), ProjectTask.find({ project: source._id, kind: 'task', milestone: { $ne: null } }).select('title details work milestone estimateHours priority').sort('createdAt').lean()]);
    if (!old.milestones.length) throw fail(409, 'That project has no plan to copy.');
    const sorted = [...old.milestones].sort((a, b) => a.planned.localeCompare(b.planned));
    const [first, last] = [sorted[0].planned, sorted[sorted.length - 1].planned];
    const span = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
    // The same rhythm, stretched or squeezed to the new dates.
    const scale = sorted.length > 1 && span(first, last) ? span(start, end) / span(first, last) : 0;
    milestones = sorted.map((m) => ({ title: m.title, due: scale ? addDays(start, Math.round(span(first, m.planned) * scale)) : end, tasks: tasks.filter((t) => String(t.milestone) === String(m._id)).map(({ title, details, work, estimateHours, priority }) => ({ title, details, work, estimateHours, priority })) }));
    checklist = old.checklist.map((c) => ({ title: c.title, group: c.group }));
  }
  // Milestones from the handover stay, because the payments wait for them.
  const kept = plan.milestones.length;
  plan.milestones.push(...milestones.map((m) => ({ title: m.title, due: m.due, planned: m.due })));
  if (!plan.checklist.length) plan.checklist = checklist;
  await plan.save();
  await ProjectTask.insertMany(milestones.flatMap((m, i) => m.tasks.map((t) => ({ ...t, owner: req.companyOwnerId, project: project._id, milestone: plan.milestones[kept + i]._id, due: m.due, createdBy: req.user._id }))));
  await updateProgress(project._id);
  return null;
}, 201));

// ── The four lists of a plan ────────────────────────────────────────────────
const LISTS = { milestones: ['title', 'startOn', 'due', 'revisedOn', 'blocker', 'note'], materials: ['title', 'due', 'note'], risks: ['title', 'likelihood', 'impact', 'response'], checklist: ['title', 'group', 'skipped'] };

async function openList(req) {
  const { list } = req.params;
  if (!Object.hasOwn(LISTS, list)) throw fail(404, 'List not found.');
  const project = await findProject(req);
  const plan = await planFor(req.companyOwnerId, project._id);
  const item = req.params.item && plan[list].id(req.params.item);
  if (req.params.item && !item) throw fail(404, 'This is no longer on the list. Refresh and look again.');
  const values = pick(req.body, LISTS[list]);
  for (const key of ['due', 'startOn', 'revisedOn']) if (values[key] === '') values[key] = null;
  noPasswords(values.title, values.note, values.response, values.blocker);
  return { list, project, plan, item, values };
}

router.post('/:id/plan/:list', route(async (req) => {
  const { list, plan, values, project } = await openList(req);
  if (plan[list].length >= 100) throw fail(409, 'This list is full.');
  plan[list].push(list === 'milestones' ? { ...values, planned: values.due } : values);
  await plan.save();
  if (list === 'risks') projectNews('risk.added', project, req.companyOwnerId, req.user, 'plan', { risk: values.title, impact: values.impact || 'medium' });
  return null;
}, 201));

// `done: true` finishes an item, `false` opens it again.
router.patch('/:id/plan/:list/:item', route(async (req) => {
  const { list, project, plan, item, values } = await openList(req);
  item.set(values);
  // Until the brief is agreed the dates are still a draft.
  if (list === 'milestones' && values.due && !plan.agreedOn) item.planned = values.due;
  const { done } = req.body;
  const finishing = done === true && !item.doneOn;
  if (finishing) item.set({ doneOn: todayKey(), doneBy: req.user._id });
  if (done === false) item.set({ doneOn: null, doneBy: null });
  await plan.save();
  if (finishing && list === 'milestones') projectNews('milestone.done', project, req.companyOwnerId, req.user, 'plan', { milestone: item.title, due: item.due });
  if (finishing && list === 'milestones') await announceReady(req.companyOwnerId, project._id, { milestone: item._id }, req.user);
  if (finishing && list === 'materials') projectNews('material.received', project, req.companyOwnerId, req.user, 'brief', { material: item.title });
  return null;
}));

router.delete('/:id/plan/:list/:item', route(async (req) => {
  const { list, plan, item, project } = await openList(req);
  if (list === 'milestones') {
    if (plan.agreedOn && !hasFullAccess(req.user)) throw fail(403, 'The brief is agreed, so only the Operations Manager can delete a milestone. You can still move its date.');
    if (await PaymentStage.exists({ project: project._id, milestone: item._id })) throw fail(409, 'A client payment waits for this milestone, so BD has to move the payment first. You can still change its title and date.');
    await ProjectTask.updateMany({ project: project._id, milestone: item._id }, { milestone: null });
  }
  item.deleteOne();
  await plan.save();
  return null;
}));

router.post('/:id/checklist/start', route(async (req) => {
  const plan = await planFor(req.companyOwnerId, (await findProject(req))._id);
  if (plan.checklist.length) throw fail(409, 'There already is a checklist.');
  plan.checklist = checklistFor(req.body.kind);
  await plan.save();
  return null;
}, 201));

// ── Client updates ──────────────────────────────────────────────────────────
// A first version from what happened since the last one.
router.get('/:id/updates/draft', route(async (req) => {
  const project = await findProject(req);
  const today = todayKey();
  const [last, plan, tasks] = await Promise.all([
    ProjectUpdate.findOne({ project: project._id }).sort('-day').select('day').lean(),
    planFor(req.companyOwnerId, project._id),
    ProjectTask.find({ project: project._id }).select('title status due doneAt').sort('due').lean(),
  ]);
  const since = last?.day && last.day < today ? last.day : addDays(today, -7);
  const bullets = (list) => list.map((text) => `- ${text}`).join('\n');
  const reached = plan.milestones.filter((m) => m.doneOn && m.doneOn >= since);
  const coming = plan.milestones.filter((m) => !m.doneOn && m.due <= addDays(today, 14));
  return {
    health: project.healthStatus,
    done: bullets([...reached.map((m) => `Milestone reached: ${m.title}`), ...tasks.filter((t) => t.status === 'done' && todayKey(t.doneAt) >= since).map((t) => t.title)]),
    next: bullets([...tasks.filter((t) => ['in_progress', 'review'].includes(t.status) || (t.status === 'todo' && t.due && t.due <= addDays(today, 7))).map((t) => t.title), ...coming.map((m) => `${m.title} (${m.due})`)].slice(0, 12)),
    needed: bullets(plan.materials.filter((m) => !m.doneOn).map((m) => (m.due ? `${m.title} (by ${m.due})` : m.title))),
  };
}));

router.post('/:id/updates', route(async (req) => {
  const before = await findProject(req);
  const data = pick(req.body, ['health', 'summary', 'done', 'next', 'needed']);
  noPasswords(data.summary, data.done, data.next, data.needed);
  const update = await ProjectUpdate.create({ ...data, owner: req.companyOwnerId, project: before._id, day: todayKey(), by: req.user._id });
  const project = await Project.findByIdAndUpdate(before._id, { healthStatus: update.health }, { new: true });
  projectChanged(before, project, { owner: req.companyOwnerId, actor: req.user._id });
  projectNews('update.sent', project, req.companyOwnerId, req.user, 'updates');
  return null;
}, 201));

router.delete('/:id/updates/:update', route(async (req) => {
  const project = await findProject(req);
  if (!(await ProjectUpdate.findOneAndDelete({ _id: req.params.update, project: project._id }))) throw fail(404, 'Update not found.');
  return null;
}));

// ── Handover ────────────────────────────────────────────────────────────────
router.put('/:id/handover', route(async (req) => {
  const project = await findProject(req);
  const plan = await planFor(req.companyOwnerId, project._id);
  if (!plan.deliveredOn) throw fail(409, 'Set the stage to Delivered first.');
  const values = pick(req.body, ['acceptedOn', 'supportUntil', 'rating', 'feedback', 'lessons']);
  for (const key of ['acceptedOn', 'supportUntil']) {
    if (values[key] === '') values[key] = null;
    if (values[key] && !isDateKey(values[key])) throw fail(400, 'Choose a date.');
  }
  if (values.acceptedOn > todayKey()) throw fail(400, 'The client cannot have accepted it in the future.');
  if (values.rating === '') values.rating = null;
  const accepting = values.acceptedOn && !plan.acceptedOn;
  plan.set(values);
  await plan.save();
  if (accepting) projectNews('project.accepted', project, req.companyOwnerId, req.user, 'launch');
  return null;
}));

module.exports = router;
