// Client support: what clients report after delivery, and what their support plan promises. No prices anywhere.
const express = require('express');
const ProjectAssignment = require('../models/ProjectAssignment');
const ProjectPlan = require('../models/ProjectPlan');
const Project = require('../models/Project');
const SupportTicket = require('../models/SupportTicket');
const TimeLog = require('../models/TimeLog');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { fail, noPasswords, pick, projectFilter, route, same } = require('../utils/projects/access');
const { COUNTED } = require('../utils/projects/metrics');
const { planFor } = require('../utils/projects/progress');
const { TARGETS, clockOf, dueFor, officeOf, targetsOf } = require('../utils/support/clock');
const { ticketEvent } = require('../utils/support/events');
const { DELIVERED, OPEN, hoursThisMonth, isDeveloper, linkTo, notCovered, planOf, plansFor, supportOnly, ticketFilter } = require('../utils/support/tickets');
const { addDays, isDateKey, todayKey } = require('../utils/calendar');
const { tellUsers } = require('../utils/notify');

const router = express.Router();
router.use(protect, supportOnly);

const FIELDS = ['title', 'details', 'contact', 'source', 'kind', 'priority'];
const LOG_DAYS = 14;
const SHOW_DAYS = 90; // how long finished tickets stay in the list
const managersOnly = (req, res, next) => (isDeveloper(req.user) ? next(fail(403, 'Your project manager or BD does this.')) : next());

// Who can get the tickets of each project: its managers, and the developers who are or were on it.
async function teamsOf(owner, projects) {
  const assigned = await ProjectAssignment.find({ owner, project: { $in: projects.map((p) => p._id) } }).select('project employee').lean();
  const developers = await User.find({ companyOwner: owner, role: 'developer', status: 'active', employee: { $in: assigned.map((a) => a.employee) } }).select('name employee').sort('name').lean();
  return (project) => [
    ...(project.projectManagers || []).filter((m) => m.name).map((m) => ({ _id: m._id, name: m.name, manager: true })),
    ...developers.filter((d) => assigned.some((a) => same(a.project, project) && same(a.employee, d.employee))).map((d) => ({ _id: d._id, name: d.name })),
  ];
}

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const developer = isDeveloper(req.user);
  const since = new Date(Date.now() - SHOW_DAYS * 86400000);
  const [projects, tickets, office] = await Promise.all([
    developer ? [] : Project.find({ ...(await projectFilter(req)), ...DELIVERED }).select('name clientName projectManagers bd').populate('projectManagers bd', 'name').sort('name').lean(),
    SupportTicket.find({ ...(await ticketFilter(req)), $or: [{ status: { $in: OPEN } }, { solvedAt: { $gte: since } }] })
      .select('-told -owner').populate('project', `name ${developer ? '' : 'clientName'}`).populate('assignee createdBy notes.by', 'name').populate('bug', 'title status').populate('change', 'title status').sort('-createdAt').lean(),
    officeOf(owner),
  ]);
  const ids = [...new Map([...projects, ...tickets.map((t) => t.project).filter(Boolean)].map((p) => [String(p._id), p._id])).values()];
  const [plans, used, spent, teamOf] = await Promise.all([
    plansFor(ids),
    hoursThisMonth(ids),
    TimeLog.aggregate([{ $match: { ticket: { $in: tickets.map((t) => t._id) }, status: COUNTED } }, { $group: { _id: '$ticket', hours: { $sum: '$hours' } } }]),
    teamsOf(owner, projects),
  ]);
  const planAt = (id) => plans.find((p) => same(p.project, id));
  const usedAt = (id) => used.get(String(id)) || 0;
  const now = Date.now();
  return {
    today: todayKey(),
    manages: !developer,
    earliest: addDays(todayKey(), -LOG_DAYS),
    office: office.hours,
    usual: TARGETS,
    projects: projects.map((p) => ({ ...p, team: teamOf(p), plan: planOf(planAt(p._id)), targets: targetsOf(planAt(p._id)), used: usedAt(p._id), open: tickets.filter((t) => same(t.project, p) && OPEN.includes(t.status)).length })),
    tickets: tickets.filter((t) => t.project).map(({ stops, ...t }) => {
      const plan = planAt(t.project._id);
      return {
        ...t,
        hours: spent.find((s) => same(s._id, t._id))?.hours || 0,
        clock: clockOf({ ...t, stops }, targetsOf(plan), office, now),
        notCovered: OPEN.includes(t.status) ? notCovered(t, planOf(plan), usedAt(t.project._id)) : '',
      };
    }),
  };
}));

// ── Tickets ─────────────────────────────────────────────────────────────────
async function findTicket(req) {
  const ticket = await SupportTicket.findOne({ _id: req.params.id, ...(await ticketFilter(req)) });
  if (!ticket) throw fail(404, 'Ticket not found, or it is not yours.');
  return { ticket, project: await Project.findById(ticket.project).select('name projectManagers bd').populate('projectManagers', 'name').lean() };
}
async function readTicket(req, project) {
  const values = pick(req.body, FIELDS);
  noPasswords(values.title, values.details, values.contact);
  if (req.body.assignee !== undefined) {
    values.assignee = req.body.assignee || null;
    if (values.assignee && !(await teamsOf(req.companyOwnerId, [project]))(project).some((p) => same(p, values.assignee))) throw fail(400, 'Choose a project manager or a developer of this project.');
  }
  return values;
}
const textOf = (req, needed) => {
  const text = String(req.body.text || '').trim();
  if (needed && !text) throw fail(400, needed);
  if (text.length > 2000) throw fail(400, 'Keep it under 2,000 characters.');
  noPasswords(text);
  return text;
};
// Changes it only if nobody else moved it on first.
async function move(ticket, changes, push) {
  const done = await SupportTicket.findOneAndUpdate({ _id: ticket._id, status: ticket.status }, { $set: changes, ...(push && { $push: push }) }, { new: true });
  if (!done) throw fail(409, 'Someone else has just changed this ticket. Look again.');
  return done;
}
const note = (req, kind, text) => ({ kind, text, by: req.user._id, at: new Date() });
const given = (ticket, project, req) => { if (ticket.assignee && !same(ticket.assignee, req.user)) ticketEvent('assigned', ticket, project, req.user); };
// Whoever wrote it down and whoever works on it, without the one who just did something.
const tellBoth = (req, ticket, title, message) => Promise.all([ticket.createdBy, ticket.assignee].filter((id, i, all) => id && !same(id, req.user) && !(i && same(id, all[0]))).map(async (id) => {
  const person = await User.findById(id).select('role').lean();
  if (person) await tellUsers(req.companyOwnerId, [id], { title, message, link: linkTo(ticket, isDeveloper(person) ? '/development' : undefined) });
}));
async function timing(req, ticket, what) {
  const [[plan], office] = await Promise.all([plansFor([ticket.project]), officeOf(req.companyOwnerId)]);
  return dueFor(what, ticket, targetsOf(plan), office);
}
const answered = async (req, ticket) => (ticket.firstAnswerAt ? {} : { firstAnswerAt: new Date(), answeredLate: (await timing(req, ticket, 'answer')).late });
const goOn = (ticket) => (ticket.stops.length && !ticket.stops.at(-1).to ? { [`stops.${ticket.stops.length - 1}.to`]: new Date() } : {});

router.post('/tickets', managersOnly, route(async (req) => {
  const project = await Project.findOne({ $and: [{ _id: req.body.project || null }, await projectFilter(req), DELIVERED] }).select('name projectManagers bd').populate('projectManagers', 'name').lean();
  if (!project) throw fail(404, 'Choose a project that is delivered and that you follow.');
  const ticket = await SupportTicket.create({ ...(await readTicket(req, project)), owner: req.companyOwnerId, project: project._id, createdBy: req.user._id });
  ticketEvent('opened', ticket, project, req.user);
  if (ticket.priority === 'urgent') ticketEvent('urgent', ticket, project, req.user);
  given(ticket, project, req);
  return { _id: ticket._id };
}, 201));

router.patch('/tickets/:id', managersOnly, route(async (req) => {
  const { ticket, project } = await findTicket(req);
  if (ticket.status === 'closed') throw fail(409, 'This ticket is closed. Open it again to change it.');
  const before = { assignee: ticket.assignee, priority: ticket.priority };
  ticket.set(await readTicket(req, project));
  // With more time it can become late a second time, and then somebody hears it again.
  if (ticket.isModified('priority')) for (const what of ['answer', 'solve']) if (ticket.told[what] && !(await timing(req, ticket, what)).late) ticket.told[what] = null;
  await ticket.save();
  if (ticket.priority === 'urgent' && before.priority !== 'urgent') ticketEvent('urgent', ticket, project, req.user);
  if (!same(ticket.assignee, before.assignee)) given(ticket, project, req);
  return null;
}));

// What the client was told. With `waiting` it is their turn, and the clock stops.
router.post('/tickets/:id/answer', route(async (req) => {
  const { ticket } = await findTicket(req);
  const text = textOf(req, 'Write what you told the client.');
  if (!['new', 'in_progress'].includes(ticket.status)) throw fail(409, 'This ticket is not being worked on. Look again.');
  const waits = req.body.waiting === true;
  const done = await move(ticket, { ...(await answered(req, ticket)), status: waits ? 'waiting' : 'in_progress' }, { notes: note(req, 'answer', text), ...(waits && { stops: { from: new Date(), to: null } }) });
  await tellBoth(req, done, `The client was answered: ${ticket.title}`, text);
  return null;
}));

router.post('/tickets/:id/notes', route(async (req) => {
  const { ticket } = await findTicket(req);
  const text = textOf(req, 'Write your note.');
  await SupportTicket.updateOne({ _id: ticket._id }, { $push: { notes: note(req, 'note', text) } });
  await tellBoth(req, ticket, `Note on a client ticket: ${ticket.title}`, text);
  return null;
}));

const FROM = { in_progress: ['waiting'], waiting: ['in_progress'], solved: OPEN, closed: ['solved'], reopened: ['solved', 'closed'] };
router.post('/tickets/:id/state', route(async (req) => {
  const { ticket, project } = await findTicket(req);
  const { to } = req.body;
  if (!Object.hasOwn(FROM, String(to))) throw fail(400, 'Choose what happens with this ticket.');
  if (isDeveloper(req.user) && ['closed', 'reopened'].includes(to)) throw fail(403, 'Your project manager or BD does this.');
  if (!FROM[to].includes(ticket.status)) throw fail(409, 'Someone else has just changed this ticket. Look again.');
  if (to === 'waiting' && !ticket.firstAnswerAt) throw fail(409, 'Answer the client first.');
  const text = textOf(req, to === 'reopened' && 'Say why it is open again.');
  if (to === 'in_progress') await move(ticket, { status: to, ...goOn(ticket) });
  if (to === 'waiting') await move(ticket, { status: to }, { stops: { from: new Date(), to: null } });
  if (to === 'closed') await move(ticket, { status: to });
  if (to === 'solved') {
    const late = (await timing(req, ticket, 'solve')).late;
    // From now on the clock stands still, in case it is opened again.
    const done = await move(ticket, { ...(await answered(req, ticket)), status: to, solvedAt: new Date(), solvedLate: late }, { notes: note(req, 'solved', text), ...(ticket.status !== 'waiting' && { stops: { from: new Date(), to: null } }) });
    ticketEvent('solved', done, project, req.user);
    await tellBoth(req, done, `Solved: ${ticket.title}`, `${project.name}. Tell the client, and close the ticket when they agree.${text ? `\nWhat was done: ${text}` : ''}`);
  }
  if (to === 'reopened') {
    const done = await move(ticket, { status: 'in_progress', solvedAt: null, solvedLate: null, reopened: ticket.reopened + 1, ...goOn(ticket) }, { notes: note(req, 'reopened', text) });
    await tellBoth(req, done, `Open again: ${ticket.title}`, text);
  }
  return null;
}));

// Ordinary hours on the project, which the project manager approves like all others.
router.post('/tickets/:id/time', route(async (req) => {
  const { ticket } = await findTicket(req);
  if (ticket.status === 'closed') throw fail(409, 'This ticket is closed. Open it again to log more time.');
  const { date } = req.body;
  const hours = Number(req.body.hours);
  if (!isDateKey(date) || date > todayKey() || date < addDays(todayKey(), -LOG_DAYS)) throw fail(400, `Choose a day in the last ${LOG_DAYS} days.`);
  if (!(hours > 0) || hours > 24) throw fail(400, 'Enter between 0 and 24 hours.');
  const mine = { owner: req.companyOwnerId, loggedBy: req.user._id, date: new Date(date), status: { $ne: 'rejected' } };
  if ((await TimeLog.find(mine).select('hours').lean()).reduce((s, l) => s + l.hours, hours) > 24) throw fail(400, 'That is more than 24 hours on one day.');
  await TimeLog.create({ owner: req.companyOwnerId, project: ticket.project, ticket: ticket._id, employee: req.user.employee || null, date: new Date(date), hours, taskTitle: ticket.title, taskDetails: textOf(req), status: 'submitted', loggedBy: req.user._id });
  return null;
}, 201));

router.delete('/tickets/:id', managersOnly, route(async (req) => {
  const { ticket } = await findTicket(req);
  if (await TimeLog.exists({ ticket: ticket._id })) throw fail(409, 'Time is logged on this ticket, so it stays. Solve and close it instead.');
  await ticket.deleteOne();
  return null;
}));

// ── Plans ───────────────────────────────────────────────────────────────────
const number = (value, most, message, empty = null) => {
  if (value === '' || value === null || value === undefined) return empty;
  if (!(Number(value) > 0) || Number(value) > most) throw fail(400, message);
  return Number(value);
};
router.put('/plans/:project', managersOnly, route(async (req) => {
  const project = await Project.findOne({ $and: [{ _id: req.params.project }, await projectFilter(req), DELIVERED] }).select('_id').lean();
  if (!project) throw fail(404, 'Project not found, not delivered yet, or not yours.');
  const { from, until, kind, note: about = '' } = req.body;
  if (!isDateKey(from) || !isDateKey(until)) throw fail(400, 'Choose the first and the last day.');
  if (until < from) throw fail(400, 'The last day cannot be before the first day.');
  if (!['free', 'paid'].includes(kind)) throw fail(400, 'Choose free or paid support.');
  noPasswords(about);
  const targets = Object.fromEntries(Object.entries(TARGETS).map(([priority, usual]) => {
    const given = req.body.targets?.[priority] || {};
    const values = { answer: number(given.answer, 1000, 'Answer times must be a number of hours above 0.', usual.answer), solve: number(given.solve, 1000, 'Times to solve must be a number of hours above 0.', usual.solve) };
    if (values.solve < values.answer) throw fail(400, 'Solving cannot be promised sooner than the first answer.');
    return [priority, values];
  }));
  const plan = await planFor(req.companyOwnerId, project._id);
  const hours = number(req.body.hours, 1000, 'Hours per month must be above 0. Leave it empty for no limit.');
  plan.set({ supportUntil: until, support: { from, kind, hours, targets, note: about, toldMonth: hours === plan.support?.hours ? plan.support.toldMonth : '' } });
  await plan.save();
  return null;
}));

module.exports = router;
