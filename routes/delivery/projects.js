// One project: its brief, plan, client updates, launch and handover.
const express = require('express');
const ChangeRequest = require('../../models/ChangeRequest');
const Project = require('../../models/Project');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectNote = require('../../models/ProjectNote');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const ProjectUpdate = require('../../models/ProjectUpdate');
const TimeLog = require('../../models/TimeLog');
const { protect } = require('../../middleware/auth');
const { fail, findProject, followsProjects, noPasswords, pick, projectFilter, route, runsProjects, same, seesPrices } = require('../../utils/projects/access');
const { projectNews } = require('../../utils/projects/events');
const { inOrder } = require('../../utils/projects/order');
const { COUNTED } = require('../../utils/projects/metrics');
const { PLANS, checklistFor, choices, datedPlan } = require('../../utils/projects/plans');
const { FINISHED, checkReady, keyOf, noteStage, planFor, updateProgress } = require('../../utils/projects/progress');
const { milestoneTracker } = require('../../utils/projects/milestones');
const { closeNotes, sideOf, visibleNotes } = require('../../utils/projects/notes');
const { changeTimeline, noteMilestone } = require('../../utils/projects/timeline');
const { projectRows, slim } = require('../../utils/projects/rows');
const { agreedPrice, askForReview, correctProject, createProject, gaps, makesProjects, reviewState, tellBd } = require('../../utils/projects/sheet');
const { projectChanged } = require('../../utils/recordEvents');
const { bdPeople, mine, readPerson, runsBd, settingsFor, worksInBd } = require('../../utils/bd/access');
const { weeksToAdd } = require('../../utils/bd/hours');
const { FEES } = require('../../utils/bd/leads');
const { announceReady, stagesOf } = require('../../utils/bd/stages');
const Lead = require('../../models/Lead');
const PaymentStage = require('../../models/PaymentStage');
const User = require('../../models/User');
const { addDays, isDateKey, todayKey } = require('../../utils/calendar');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
const only = (test, message) => (req, res, next) => (test(req.user) ? next() : next(fail(403, message)));
const makersOnly = only(makesProjects, 'Only BD, an admin or the Operations Manager can create projects.');

// BD writes the project sheet until the project manager accepts it. After that BD follows along, and only ticks what
// the client has sent.
const BD_WRITES = [/^\/[^/]+\/(sheet|review|timeline)$/, /^\/[^/]+\/brief$/, /^\/[^/]+\/plan\/(milestones|materials)(\/|$)/];
router.use(protect, only(followsProjects, 'Only project managers and BD can open projects.'), (req, res, next) => {
  if (req.method === 'GET' || runsProjects(req.user) || (req.method === 'POST' && req.path === '/') || BD_WRITES.some((w) => w.test(req.path))) return next();
  return next(fail(403, 'Only the project manager can do this.'));
});
const mayWriteSheet = (req, plan) => {
  if (!runsProjects(req.user) && !['waiting', 'question'].includes(reviewState(plan))) throw fail(403, 'The project manager runs this project now. Ask them for the change.');
};

router.get('/', route(async (req) => {
  const rows = (await projectRows(await projectFilter(req))).map(slim);
  if (!worksInBd(req.user)) return rows;
  const [stages, money] = await Promise.all([stagesOf(req.companyOwnerId, rows.map((p) => p._id)), Project.find({ _id: { $in: rows.map((p) => p._id) } }).select('type currency fixedAmount hourlyRate totalEarned').lean()]);
  return rows.map((p) => {
    const own = stages.filter((s) => same(s.project, p));
    const sum = (state) => own.filter((s) => s.state === state).reduce((t, s) => t + s.amount, 0);
    return { ...p, money: { ...money.find((m) => same(m, p)), ready: sum('ready'), requested: sum('requested') } };
  });
}));

router.get('/milestones', route(async (req) => ({ today: todayKey(), projects: await milestoneTracker(req.companyOwnerId, await projectFilter(req), { money: worksInBd(req.user) }) })));

// What the form for a new project offers, filled in from the client it was won from.
router.get('/new', makersOnly, route(async (req) => {
  const owner = req.companyOwnerId;
  const [managers, people, lead, settings] = await Promise.all([
    User.find({ companyOwner: owner, role: 'project_manager', status: 'active' }).select('name').sort('name').lean(),
    runsBd(req.user) ? bdPeople(owner) : [],
    req.query.lead ? Lead.findOne({ _id: req.query.lead, ...mine(req, 'bd') }).populate('prospect', 'email').lean() : null,
    settingsFor(owner),
  ]);
  if (req.query.lead && !lead) throw fail(404, 'Client not found, or they are not yours.');
  if (lead?.project) throw fail(409, 'This client has already been handed over.');
  if (lead?.status === 'dead') throw fail(409, 'This lead is dead. Open it again first.');
  // How long the plans take when there is no deadline yet is up to whoever fills in the dates.
  return { today: todayKey(), managers, people, lead, fees: FEES, niches: settings.niches, plans: Object.entries(PLANS).map(([key, p]) => ({ key, label: p.label, milestones: p.milestones.map(({ title, at }) => ({ title, at })) })) };
}));

router.post('/', makersOnly, route(async (req) => {
  const owner = req.companyOwnerId;
  let lead = null;
  if (req.body.lead) {
    lead = await Lead.findOne({ _id: req.body.lead, ...mine(req, 'bd') });
    if (!lead) throw fail(404, 'Client not found, or they are not yours.');
    if (lead.project) throw fail(409, 'This client has already been handed over.');
    if (lead.status === 'dead') throw fail(409, 'This lead is dead. Open it again first.');
  }
  // Admins make projects for the company, so nobody in BD has won it unless they say so.
  const inBd = ['bd', 'bd_manager'].includes(req.user.role);
  const bd = lead ? lead.bd : req.body.bd || inBd ? await readPerson(req, req.body.bd) : null;
  const project = await createProject({ owner, user: req.user, body: req.body, lead, bd });
  return { _id: project._id, name: project.name };
}, 201));

router.get('/:id', route(async (req) => {
  const project = await findProject(req);
  const plan = await planFor(req.companyOwnerId, project._id);
  await plan.populate('review.sentBy review.acceptedBy review.notes.by agreedBy timeline.by milestones.doneBy materials.doneBy checklist.doneBy', 'name');
  const [tasks, changes, updates, team, hours, others] = await Promise.all([
    ProjectTask.find({ project: project._id }).populate('assignee', 'employeeName designation').lean(),
    ChangeRequest.find({ project: project._id }).populate('createdBy decidedBy answeredBy', 'name').sort('-createdAt').lean(),
    ProjectUpdate.find({ project: project._id }).populate('by', 'name').sort('-day -createdAt').limit(60).lean(),
    ProjectAssignment.find({ project: project._id, status: 'active' }).select('employee roleTitle').populate('employee', 'employeeName status').lean(),
    TimeLog.aggregate([{ $match: { project: project._id, status: COUNTED } }, { $group: { _id: '$task', hours: { $sum: '$hours' } } }]),
    ProjectPlan.find({ owner: req.companyOwnerId, 'milestones.0': { $exists: true }, project: { $in: await Project.find({ ...(await projectFilter(req)), _id: { $ne: project._id } }).distinct('_id') } }).select('project').populate('project', 'name').lean(),
  ]);
  const loggedOn = Object.fromEntries(hours.map((h) => [String(h._id), h.hours]));
  const prices = seesPrices(req.user);
  const sells = worksInBd(req.user);
  const runs = runsProjects(req.user);
  const review = reviewState(plan);
  const paid = await PaymentStage.find({ project: project._id, milestone: { $ne: null } }).distinct('milestone');
  // Only for whoever may see prices: a project manager gets none of this.
  let money = null;
  if (sells) {
    const contract = await Project.findById(project._id).select('name type currency fixedAmount hourlyRate totalEarned').lean();
    const [payments, agreed, weeks, people, { clientEmail }, managers] = await Promise.all([
      stagesOf(req.companyOwnerId, [project._id]), agreedPrice(contract), weeksToAdd([contract]), runsBd(req.user) ? bdPeople(req.companyOwnerId) : [], Project.findById(project._id).select('clientEmail').lean(),
      review && review !== 'accepted' ? User.find({ companyOwner: req.companyOwnerId, role: 'project_manager', status: 'active' }).select('name').sort('name').lean() : [],
    ]);
    money = { ...contract, agreed, payments, week: weeks[0] ? { ...weeks[0], project: undefined } : null, people, managers, clientEmail };
  }
  return {
    today: todayKey(),
    project: { ...project, deadline: keyOf(project.deadline), startDate: keyOf(project.startDate) },
    plan,
    openNotes: await ProjectNote.countDocuments({ $and: [await visibleNotes(req), { project: project._id, status: 'open' }] }),
    // Who this person can write to about the project.
    writes: { side: sideOf(req.user), aboveBd: sideOf(req.user) === 'bd_manager' && req.user.role !== 'bd_manager', projects: [{ _id: project._id, name: project.name, bd: !!project.bd && !same(project.bd, req.user), manager: project.projectManagers.length > 0 }], milestones: plan.milestones.filter((m) => !m.doneOn).map((m) => ({ _id: m._id, title: m.title })) },
    paymentWaits: paid, // which milestones the client pays for; never how much
    tasks: tasks.sort(inOrder).map((t) => ({ ...t, hours: loggedOn[t._id] || 0 })),
    changes: changes.map(({ price, currency, ...c }) => ({ ...c, ...(prices && { price, currency }), canDecide: c.status === 'waiting' && hasFullAccess(req.user) })),
    updates,
    team: team.filter((a) => a.employee?.status === 'active').map((a) => ({ _id: a.employee._id, name: a.employee.employeeName, role: a.roleTitle })),
    hours: hours.reduce((s, h) => s + h.hours, 0),
    seesPrices: prices,
    review,
    missing: review && review !== 'accepted' ? gaps(project, plan) : [],
    money,
    can: { run: runs, sheet: runs || ['waiting', 'question'].includes(review), correct: sells && ['waiting', 'question'].includes(review), materials: true },
    starters: { standard: choices, projects: others.filter((o) => o.project).map((o) => ({ key: o.project._id, label: o.project.name })) },
  };
}));

// ── The handover, from BD to the project manager ────────────────────────────
router.patch('/:id/sheet', only(worksInBd, 'Only BD can correct this.'), route(async (req) => {
  const project = await findProject(req);
  const review = reviewState(await planFor(req.companyOwnerId, project._id));
  if (!review || review === 'accepted') throw fail(409, 'The project manager has accepted this project, so an admin or the Operations Manager changes it under Contract and payments.');
  await correctProject({ owner: req.companyOwnerId, project, body: req.body });
  return null;
}));

// `accept` starts the work, `ask` sends it back to BD with a question, `answer` sends it to the project manager again.
router.post('/:id/review', route(async (req) => {
  const owner = req.companyOwnerId;
  const project = await findProject(req);
  const plan = await planFor(owner, project._id);
  const { what } = req.body;
  const text = String(req.body.text || '').trim();
  const state = reviewState(plan);
  if (!state || state === 'accepted') throw fail(409, state ? 'This project is already accepted.' : 'There is nothing to review here.');
  noPasswords(text);
  if (what === 'answer') {
    if (!worksInBd(req.user)) throw fail(403, 'BD answers this.');
    if (state !== 'question') throw fail(409, 'There is no open question.');
    if (!text) throw fail(400, 'Write your answer.');
    plan.review.notes.push({ day: todayKey(), by: req.user._id, text });
    plan.review.withBd = false;
    await plan.save();
    await askForReview(owner, project, `BD answered: ${text}`);
    return null;
  }
  if (!runsProjects(req.user)) throw fail(403, 'The project manager reviews this.');
  if (what === 'ask') {
    if (!text) throw fail(400, 'Write your question.');
    plan.review.notes.push({ day: todayKey(), by: req.user._id, text });
    plan.review.withBd = true;
    await plan.save();
    // Whoever made it can answer when nobody in BD won it.
    await tellBd(owner, project.bd ? project : { ...project, bd: plan.review.sentBy }, req.user, 'A question about the handover', text);
    return null;
  }
  if (what !== 'accept') throw fail(400, 'Choose what to do.');
  if (!project.projectManagers.length) throw fail(409, 'Choose a project manager first.');
  plan.set({ 'review.acceptedOn': todayKey(), 'review.acceptedBy': req.user._id, 'review.withBd': false });
  // The client agreed to it when they hired us, so what is included is fixed from here on.
  if (!plan.agreedOn && plan.brief.overview && plan.brief.included.length) plan.set({ agreedOn: todayKey(), agreedBy: req.user._id });
  await plan.save();
  if (plan.agreedOn) projectNews('brief.agreed', project, owner, req.user, 'brief');
  await tellBd(owner, project, req.user, 'The handover is accepted', 'The work can start. You are told when a milestone is reached.');
  return null;
}));

// The deadline, a revision, or both. BD and the project manager can each do it, and the other one hears about it.
router.post('/:id/timeline', route(async (req) => changeTimeline(req, await findProject(req)), 201));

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
  mayWriteSheet(req, plan);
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
  // Milestones that BD agreed with the client stay, and the usual ones come around them, once.
  if (plan.milestones.length && (await ProjectTask.exists({ project: project._id, milestone: { $ne: null } }))) throw fail(409, 'This project already has a plan.');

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
  if (list === 'milestones') mayWriteSheet(req, plan);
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
  if (list === 'milestones' && req.body.done !== undefined && !runsProjects(req.user)) throw fail(403, 'The project manager ticks a milestone when it is reached.');
  const { due, blocker } = item;
  if (list === 'milestones' && values.due && values.due !== due && reviewState(plan) !== 'waiting' && reviewState(plan) !== 'question') noteMilestone(plan, item, values.due, req.user);
  item.set(values);
  // Until the brief is agreed the dates are still a draft.
  if (list === 'milestones' && values.due && !plan.agreedOn) item.planned = values.due;
  const { done } = req.body;
  const finishing = done === true && !item.doneOn;
  if (finishing) item.set({ doneOn: todayKey(), doneBy: req.user._id });
  if (done === false) item.set({ doneOn: null, doneBy: null });
  await plan.save();
  // What was asked for in a note is finished along with it.
  if (finishing && list === 'materials') await closeNotes(req, { material: item._id });
  if (list === 'milestones' && (finishing || (blocker && !item.blocker))) await closeNotes(req, { milestone: item._id, kind: 'blocker' });
  if (finishing && list === 'milestones') projectNews('milestone.done', project, req.companyOwnerId, req.user, 'plan', { milestone: item.title, due: item.due });
  if (list === 'milestones') {
    const tell = (title, message) => tellBd(req.companyOwnerId, project, req.user, title, message);
    if (finishing && !(await announceReady(req.companyOwnerId, project._id, { milestone: item._id }, req.user))) await tell('Milestone reached', item.title);
    if (item.blocker && item.blocker !== blocker) await tell('Held up', `${item.title}: ${item.blocker}`);
    if (item.due !== due && reviewState(plan) === 'accepted') await tell('New date', `${item.title} is now planned for ${item.due}, before that ${due}.`);
  }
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
  await tellBd(req.companyOwnerId, before, req.user, 'Client update ready', data.summary || '', 'updates');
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
