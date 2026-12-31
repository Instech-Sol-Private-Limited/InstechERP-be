// The deadline and the revisions of a project, each with a reason, so nobody has to remember why a date moved.
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const { addDays, isDateKey, todayKey } = require('../calendar');
const { tellUsers } = require('../notify');
const { fail, noPasswords, same } = require('./access');
const { linkTo } = require('./events');

const { REASONS } = ProjectPlan;
const keyOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null);
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const nice = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// How many days of the deadline were added because we needed longer ourselves.
const ownDays = (plan) => (plan?.timeline || []).filter((t) => t.reason === 'ours' && t.what === 'deadline' && t.from && t.to).reduce((s, t) => s + Math.max(0, daysBetween(t.from, t.to)), 0);

// One milestone that was given another date in the plan.
const noteMilestone = (plan, item, due, user) => plan.timeline.push({ day: todayKey(), by: user._id, reason: 'other', what: 'milestone', milestone: item.title, from: item.due, to: due });

// The deadline changed on the contract page.
async function noteDeadline(owner, before, project, user) {
  const [from, to] = [keyOf(before.deadline), keyOf(project.deadline)];
  if (from === to) return;
  await ProjectPlan.updateOne({ project: project._id }, { $setOnInsert: { owner }, $push: { timeline: { day: todayKey(), by: user._id, reason: from ? 'other' : 'first', what: 'deadline', text: 'Changed under Contract and payments', from, to } } }, { upsert: true });
}

// { reason, text, deadline, milestone (the one the client wants revised), moveFrom (this open milestone and the later ones move along) }
async function changeTimeline(req, project) {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const { milestone, moveFrom } = req.body;
  const text = String(req.body.text || '').trim();
  noPasswords(text);
  if (project.status !== 'active') throw fail(409, 'This project is not active.');
  const plan = await ProjectPlan.findOneAndUpdate({ project: project._id }, { $setOnInsert: { owner, project: project._id } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  const from = keyOf(project.deadline);
  const to = req.body.deadline || from;
  if (to && !isDateKey(to)) throw fail(400, 'Choose a date.');
  const changes = to !== from;
  if (changes && to < today) throw fail(400, 'The new deadline has already passed.');
  const reason = changes && !from ? 'first' : req.body.reason;
  if (!Object.hasOwn(REASONS, String(reason)) || (reason === 'first' && from)) throw fail(400, 'Choose the reason.');
  if (reason !== 'first' && !text) throw fail(400, reason === 'revision' ? 'Write what the client wants changed.' : 'Write what happened.');
  if (!changes && reason !== 'revision') throw fail(400, 'Choose the new deadline.');

  const revised = milestone ? plan.milestones.id(milestone) : null;
  if (milestone && !revised) throw fail(404, 'This milestone is no longer in the plan. Refresh and look again.');
  if (revised) revised.revisedOn = today;

  const days = changes && from ? daysBetween(from, to) : 0;
  let moving = [];
  if (moveFrom && days) {
    const first = plan.milestones.id(moveFrom);
    if (!first) throw fail(404, 'This milestone is no longer in the plan. Refresh and look again.');
    moving = plan.milestones.filter((m) => !m.doneOn && m.due >= first.due);
    for (const m of moving) {
      m.due = addDays(m.due, days);
      if (m.startOn && m.startOn > today) m.startOn = addDays(m.startOn, days);
      // Until the brief is agreed the dates are still a draft.
      if (!plan.agreedOn) m.planned = m.due;
    }
  }
  plan.timeline.push({ day: today, by: req.user._id, reason, text, what: changes ? 'deadline' : 'revision', milestone: revised?.title || '', from: changes ? from : null, to: changes ? to : null, moved: moving.length });
  await plan.validate();
  if (changes) {
    // Two people changing it at once would otherwise lose one of the reasons.
    const done = await Project.updateOne({ _id: project._id, deadline: project.deadline || null }, { deadline: new Date(to) });
    if (!done.matchedCount) throw fail(409, 'Somebody has just changed the deadline. Refresh and look again.');
  }
  await plan.save();
  // Their open tasks move along.
  if (moving.length) {
    const tasks = await ProjectTask.find({ project: project._id, milestone: { $in: moving.map((m) => m._id) }, status: { $ne: 'done' }, due: { $ne: null } }).select('due').lean();
    if (tasks.length) await ProjectTask.bulkWrite(tasks.map((t) => ({ updateOne: { filter: { _id: t._id }, update: { due: addDays(t.due, days) } } })));
  }

  const people = [...project.projectManagers, project.bd].filter((p) => p && !same(p, req.user));
  await tellUsers(owner, people, {
    title: `${changes ? (from ? 'New deadline' : 'Deadline set') : 'Client revision'}: ${project.name}`,
    message: [changes && (from ? `${nice(to)}, before that ${nice(from)}.` : `${nice(to)}.`), reason !== 'first' && `${REASONS[reason]}${revised ? ` on ${revised.title}` : ''}.`, text, moving.length && `${moving.length} ${moving.length === 1 ? 'milestone' : 'milestones'} moved along.`].filter(Boolean).join(' '),
    link: linkTo(project, 'timeline'),
  });
  return null;
}

module.exports = { changeTimeline, noteDeadline, noteMilestone, ownDays };
