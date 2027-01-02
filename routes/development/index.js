// The Development department: what each developer has to do today, what a manager has to look at, and the figures.
const express = require('express');
const BugReport = require('../../models/BugReport');
const CodeReview = require('../../models/CodeReview');
const DailyUpdate = require('../../models/DailyUpdate');
const DeveloperSkill = require('../../models/DeveloperSkill');
const DevelopmentTargets = require('../../models/DevelopmentTargets');
const ProjectTask = require('../../models/ProjectTask');
const Release = require('../../models/Release');
const TestRun = require('../../models/TestRun');
const TimeLog = require('../../models/TimeLog');
const { protect } = require('../../middleware/auth');
const { can, developmentOnly, fail, myProjects, noPasswords, pick, route, runsProjects, same } = require('../../utils/development/access');
const { FIGURES, developmentFigures } = require('../../utils/development/metrics');
const { isLate, lastRound } = require('../../utils/development/reviews');
const { developersOf } = require('../../utils/development/team');
const { linkTo, openTickets } = require('../../utils/support/tickets');
const { addDays, todayKey } = require('../../utils/calendar');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect, developmentOnly);

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const at = (tab, id) => `/development?tab=${tab}${id ? `&open=${id}` : ''}`;
const sorted = (items) => items.sort((a, b) => b.late - a.late);
const list = () => {
  const items = [];
  return [items, (title, detail, href, { late = false, day = null } = {}) => items.push({ title, detail, href, late, day })];
};

const nameOf = (projects, id) => projects.find((p) => same(p, id))?.name || '';
const running = (projects) => projects.filter((p) => p.status === 'active');

// Bugs that wait for a second test, with their latest one.
async function toRetest(projects) {
  const tasks = await ProjectTask.find({ project: { $in: projects }, kind: 'bug', status: 'review' }).select('title project assignee submittedAt').lean();
  const reports = await BugReport.find({ task: { $in: tasks.map((t) => t._id) } }).select('task retests reportedBy').lean();
  return tasks.map((t) => {
    const report = reports.find((r) => same(r.task, t._id));
    const last = report?.retests[report.retests.length - 1];
    return { ...t, reportedBy: report?.reportedBy, passed: !!last?.ok && last.at >= t.submittedAt };
  });
}

router.get('/today', route(async (req) => {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const projects = await myProjects(req);
  const ids = running(projects).map((p) => p._id);
  const [items, push] = list();

  if (!runsProjects(req.user)) {
    const employee = req.user.employee;
    const tests = can(req, 'testing');
    const [reviews, tasks, bugs, releases, update, previous, logs, runs, tickets] = await Promise.all([
      CodeReview.find({ owner, status: { $in: ['waiting', 'changes', 'approved'] }, $or: [{ reviewer: req.user._id }, { author: req.user._id }] }).populate('project author', 'name').populate('task', 'status').sort('createdAt').lean(),
      ProjectTask.find({ owner, assignee: employee, project: { $in: ids }, status: { $ne: 'done' } }).select('title project status due priority blocked checkNote returned kind').sort('due').lean(),
      toRetest(ids),
      Release.find({ preparedBy: req.user._id, $or: [{ status: 'approved' }, { status: 'draft', returnNote: { $ne: '' } }] }).lean(),
      DailyUpdate.findOne({ employee, day: today }).lean(),
      DailyUpdate.findOne({ employee, day: { $lt: today, $gte: addDays(today, -7) } }).sort('-day').lean(),
      TimeLog.find({ owner, employee, date: { $gte: new Date(`${addDays(today, -4)}T00:00:00Z`) }, status: { $nin: ['draft', 'rejected'] } }).select('taskTitle date').sort('-date').lean(),
      tests ? TestRun.find({ project: { $in: ids }, finishedAt: null, $or: [{ createdBy: req.user._id }, { release: { $ne: null } }] }).select('title project').sort('createdAt').lean() : [],
      openTickets(owner, { assignee: req.user._id }),
    ]);
    for (const t of tickets) push(`Client ticket: ${t.title}`, `${t.project.name}, ${t.clock.what === 'answer' ? 'answer the client' : 'solve it'} by`, linkTo(t, '/development'), { late: t.clock.late, day: todayKey(t.clock.due) });
    // Somebody waiting for you comes before your own work.
    for (const r of reviews.filter((x) => x.status === 'waiting' && same(x.reviewer, req.user._id) && can(req, 'reviews'))) push(`Review the code: ${r.title}`, `${r.project?.name}, asked by ${r.author?.name || 'a colleague'}, answer by`, at('reviews', r._id), { late: isLate(r, today), day: lastRound(r).answerBy });
    for (const r of reviews.filter((x) => x.status === 'changes' && same(x.author, req.user._id))) push(`Change your code: ${r.title}`, lastRound(r).note.slice(0, 160), at('reviews', r._id));
    for (const r of reviews.filter((x) => x.status === 'approved' && same(x.author, req.user._id) && x.task?.status === 'in_progress')) push(`Code approved: ${r.title}`, 'Hand in the task when it is ready', '/portal?tab=work');
    for (const t of tasks.filter((x) => x.status === 'in_progress' && x.checkNote)) push(`Sent back: ${t.title}`, t.checkNote.slice(0, 160), '/portal?tab=work');
    for (const b of bugs.filter((x) => !x.passed && !same(x.assignee, employee) && (tests || same(x.reportedBy, req.user._id)) && can(req, 'bugs', 'view'))) push(`Test the fix: ${b.title}`, nameOf(projects, b.project), at('bugs', b._id));
    for (const r of runs) push(`Finish the test run: ${r.title}`, nameOf(projects, r.project), `${at('testing', r._id)}&project=${r.project}`);
    for (const r of can(req, 'releases') ? releases : []) push(r.status === 'approved' ? `Put ${r.version} live` : `Release ${r.version} came back`, r.status === 'approved' ? `${nameOf(projects, r.project)}, approved` : r.returnNote.slice(0, 160), at('releases', r._id), r.status === 'approved' ? { late: !!r.plannedFor && r.plannedFor < today, day: r.plannedFor } : {});

    // A first version of today's update, from what is known already.
    const lastDay = logs.map((l) => l.date.toISOString().slice(0, 10)).find((d) => d < today);
    const lines = (texts) => [...new Set(texts)].slice(0, 6).join('\n');
    const next = tasks.filter((t) => t.status === 'in_progress' || (t.status === 'todo' && t.due && t.due <= addDays(today, 1)));
    return {
      today, manages: false, items: sorted(items),
      tasks: tasks.filter((t) => t.status !== 'review').map((t) => ({ ...t, project: nameOf(projects, t.project) })).sort((a, b) => (b.status === 'in_progress') - (a.status === 'in_progress')),
      checking: tasks.filter((t) => t.status === 'review').length,
      update,
      draft: { done: lines(logs.filter((l) => l.date.toISOString().slice(0, 10) === lastDay).map((l) => l.taskTitle)) || previous?.plan || '', plan: lines(next.map((t) => t.title)), blocked: lines(tasks.filter((t) => t.blocked).map((t) => `${t.title}: ${t.blocked}`)) },
    };
  }

  const month = new Date(`${addDays(today, -30)}T00:00:00Z`);
  const people = await developersOf(req, projects);
  const [reviews, bugs, retest, releases, live, updates, skills] = await Promise.all([
    CodeReview.find({ project: { $in: ids }, status: 'waiting' }).populate('reviewer', 'name').sort('createdAt').lean(),
    ProjectTask.find({ project: { $in: ids }, kind: 'bug', status: { $ne: 'done' } }).select('title project assignee status createdAt').lean(),
    toRetest(ids),
    Release.find({ project: { $in: projects.map((p) => p._id) }, $or: [{ status: 'waiting' }, { status: 'approved' }, { status: 'live', 'problem.at': { $ne: null }, 'problem.solvedAt': null }] }).lean(),
    Release.countDocuments({ project: { $in: projects.map((p) => p._id) }, status: 'live', liveAt: { $gte: month } }),
    DailyUpdate.find({ employee: { $in: people.map((p) => p._id) }, day: today }).lean(),
    DeveloperSkill.countDocuments({ employee: { $in: people.map((p) => p._id).filter((id) => !same(id, req.user.employee)) }, level: { $gt: 0 }, confirmed: null }),
  ]);
  const critical = await BugReport.find({ task: { $in: bugs.map((b) => b._id) }, severity: 'critical' }).distinct('task');
  const isCritical = (b) => critical.some((id) => same(id, b._id));
  for (const r of releases.filter((x) => x.status === 'live')) push(`Problem after release ${r.version}`, `${nameOf(projects, r.project)}. ${r.problem.what.slice(0, 140)}`, at('releases', r._id), { late: true });
  for (const b of bugs.filter((x) => isCritical(x) && x.status !== 'review')) push(`Critical bug: ${b.title}`, `${nameOf(projects, b.project)}${b.assignee ? '' : ', nobody is on it'}`, at('bugs', b._id), { late: !b.assignee });
  for (const r of releases.filter((x) => x.status === 'waiting')) push(`Release ${r.version} needs your answer`, nameOf(projects, r.project), at('releases', r._id), { day: r.plannedFor });
  for (const r of releases.filter((x) => x.status === 'approved' && x.plannedFor && x.plannedFor < today)) push(`Release ${r.version} is not live yet`, nameOf(projects, r.project), at('releases', r._id), { late: true, day: r.plannedFor });
  for (const r of reviews.filter((x) => isLate(x, today))) push(`Code review is late: ${r.title}`, `${nameOf(projects, r.project)}, waiting for ${r.reviewer?.name || 'nobody'} since`, at('reviews', r._id), { late: true, day: lastRound(r).answerBy });
  for (const b of retest.filter((x) => x.passed)) push(`Close the bug: ${b.title}`, `${nameOf(projects, b.project)}, a second test found it fixed`, at('bugs', b._id));
  const unplanned = bugs.filter((b) => !b.assignee && b.status === 'todo' && !isCritical(b)).length;
  if (unplanned) push(`${count(unplanned, 'bug')} to plan`, 'Choose who fixes them, and by when', at('bugs'));
  if (skills) push(`${count(skills, 'skill')} to confirm`, 'Your developers wrote them down', at('skills'));
  return {
    today, manages: true, items: sorted(items),
    stats: { bugs: bugs.length, critical: bugs.filter((b) => isCritical(b) && b.status !== 'review').length, reviews: reviews.length, lateReviews: reviews.filter((r) => isLate(r, today)).length, retest: retest.filter((b) => !b.passed).length, live },
    people: people.map((p) => ({ _id: p._id, name: p.employeeName, designation: p.designation, update: updates.find((u) => same(u.employee, p._id)) || null })),
  };
}));

router.put('/today', route(async (req) => {
  if (runsProjects(req.user) || !req.user.employee) throw fail(403, 'Only developers write a daily update.');
  const values = Object.fromEntries(['done', 'plan', 'blocked'].map((k) => [k, String(req.body[k] || '').trim()]));
  if (!values.plan) throw fail(400, 'Write what you will work on.');
  noPasswords(...Object.values(values));
  await DailyUpdate.findOneAndUpdate({ employee: req.user.employee, day: todayKey() }, { $set: values, $setOnInsert: { owner: req.companyOwnerId } }, { upsert: true, runValidators: true });
  return null;
}));

const managersOnly = (req) => {
  if (!runsProjects(req.user)) throw fail(403, 'Only project managers can open the figures.');
};

router.get('/figures', route(async (req) => {
  managersOnly(req);
  const projects = await myProjects(req);
  const [{ values, ...rest }, saved] = await Promise.all([developmentFigures(projects.map((p) => p._id)), DevelopmentTargets.findOne({ owner: req.companyOwnerId }).lean()]);
  return {
    ...rest,
    canSetTargets: hasFullAccess(req.user),
    figures: FIGURES.map((f) => {
      const [value, counted] = values[f.key];
      const goal = saved?.targets?.[f.key] ?? null;
      return { ...f, value, count: counted, target: goal, met: value === null || goal === null ? null : f.better === 'lower' ? value <= goal : value >= goal };
    }),
  };
}));

router.put('/targets', route(async (req) => {
  if (!hasFullAccess(req.user)) throw fail(403, 'Only the Operations Manager or the Super Admin can set these targets.');
  const targets = {};
  for (const [key, value] of Object.entries(pick(req.body, FIGURES.map((f) => f.key)))) {
    if (value === null || value === '') continue;
    const { label, unit } = FIGURES.find((f) => f.key === key);
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > (unit === '%' ? 100 : 1000)) throw fail(400, `The target for ${label.toLowerCase()} is not possible.`);
    targets[key] = number;
  }
  await DevelopmentTargets.findOneAndUpdate({ owner: req.companyOwnerId }, { targets }, { upsert: true });
  return null;
}));

module.exports = router;
