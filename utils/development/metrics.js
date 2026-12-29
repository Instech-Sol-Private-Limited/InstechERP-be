// How well software is built and delivered. The release figures follow DORA (dora.dev): they describe a team, never one person.
const BugReport = require('../../models/BugReport');
const CodeReview = require('../../models/CodeReview');
const ProjectTask = require('../../models/ProjectTask');
const Release = require('../../models/Release');
const User = require('../../models/User');
const { addDays, addMonths, todayKey } = require('../calendar');
const { WITHOUT_CODE } = require('../projects/work');
const { onTime } = require('./reviews');

const FIGURES = [
  { key: 'releases', label: 'Releases a month', unit: 'a month', better: 'higher', about: 'Put live, on average over the last three months' },
  { key: 'leadTime', label: 'From start to live', unit: 'days', better: 'lower', about: 'Half of the released tasks were live within this time' },
  { key: 'failed', label: 'Releases that caused a problem', unit: '%', better: 'lower', about: 'Something broke, and it had to be fixed or taken back' },
  { key: 'recovery', label: 'Time to solve a release problem', unit: 'hours', better: 'lower', about: 'From reporting it to a rollback or a fix, on average' },
  { key: 'hotfixes', label: 'Unplanned releases', unit: '%', better: 'lower', about: 'Hotfixes, of everything that was put live' },
  { key: 'reviewsOnTime', label: 'Code reviews answered on time', unit: '%', better: 'higher', about: 'By the end of the next working day' },
  { key: 'reviewed', label: 'Finished work with a code review', unit: '%', better: 'higher', about: 'Finished tasks with code that have an approved code review' },
  { key: 'bugsBefore', label: 'Bugs found before the client saw them', unit: '%', better: 'higher', about: 'Found by testing or by the team' },
  { key: 'bugFix', label: 'Time to fix a serious bug', unit: 'days', better: 'lower', about: 'Critical and major bugs, from the report until the fix was handed in' },
  { key: 'bugsFirstTime', label: 'Bugs fixed the first time', unit: '%', better: 'higher', about: 'Closed bugs whose fix never came back' },
];

const DAY = 86400000;
const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const round = (n) => Math.round(n * 10) / 10;
const mean = (list) => (list.length ? round(list.reduce((s, n) => s + n, 0) / list.length) : null);
const median = (list) => {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
};

// A round counts once it is answered, or once it should have been.
const dueRounds = (reviews, today) => reviews.filter((r) => r.status !== 'cancelled').flatMap((r) => r.rounds.map((x) => ({ ...x, reviewer: r.reviewer }))).filter((x) => x.answeredAt || x.answerBy < today);

async function developmentFigures(projects) {
  const today = todayKey();
  const from = addMonths(today, -12);
  const since = new Date(from);
  const recent = addMonths(today, -3);
  const filter = { project: { $in: projects } };
  const [releases, reviews, reports, done] = await Promise.all([
    Release.find({ ...filter, status: 'live', liveAt: { $gte: since } }).select('kind liveAt problem tasks').populate('tasks', 'startedAt').lean(),
    CodeReview.find({ ...filter, createdAt: { $gte: since } }).select('status reviewer rounds').lean(),
    BugReport.find({ ...filter, createdAt: { $gte: since } }).select('severity foundBy task createdAt').populate('task', 'status submittedAt doneAt returned').lean(),
    ProjectTask.find({ ...filter, status: 'done', work: { $nin: WITHOUT_CODE }, doneAt: { $gte: since } }).distinct('_id'),
  ]);
  const approved = await CodeReview.distinct('task', { task: { $in: done }, status: 'approved' });
  const rounds = dueRounds(reviews, today);
  const bugs = reports.filter((b) => b.task);
  const solved = releases.filter((r) => r.problem?.solvedAt);
  const lead = releases.flatMap((r) => r.tasks.filter((t) => t.startedAt && t.startedAt <= r.liveAt).map((t) => (r.liveAt - t.startedAt) / DAY));
  const serious = bugs.filter((b) => ['critical', 'major'].includes(b.severity) && ['review', 'done'].includes(b.task.status) && b.task.submittedAt);
  const closed = bugs.filter((b) => b.task.status === 'done');
  return {
    from,
    values: {
      releases: [releases.length ? round(releases.filter((r) => todayKey(r.liveAt) >= recent).length / 3) : null, releases.length],
      leadTime: [median(lead), lead.length],
      failed: [share(releases.filter((r) => r.problem?.at).length, releases.length), releases.length],
      recovery: [mean(solved.map((r) => (r.problem.solvedAt - r.problem.at) / 3600000)), solved.length],
      hotfixes: [share(releases.filter((r) => r.kind === 'hotfix').length, releases.length), releases.length],
      reviewsOnTime: [share(rounds.filter((x) => x.answeredAt && onTime(x)).length, rounds.length), rounds.length],
      reviewed: [share(approved.length, done.length), done.length],
      bugsBefore: [share(bugs.filter((b) => ['testing', 'team'].includes(b.foundBy)).length, bugs.length), bugs.length],
      bugFix: [mean(serious.map((b) => Math.max(0, b.task.submittedAt - b.createdAt) / DAY)), serious.length],
      bugsFirstTime: [share(closed.filter((b) => !b.task.returned).length, closed.length), closed.length],
    },
  };
}

// For a manager's monthly review. The keys are in utils/projects/kpiSources.js.
async function measureDevelopers(owner, employees, from, to) {
  const [start, end] = [new Date(`${addDays(from, -1)}T00:00:00Z`), new Date(`${addDays(to, 2)}T00:00:00Z`)];
  const inMonth = (date) => todayKey(date) >= from && todayKey(date) <= to;
  const logins = await User.find({ employee: { $in: employees }, companyOwner: owner }).select('employee').lean();
  const [reviews, fixed] = await Promise.all([
    CodeReview.find({ owner, 'rounds.askedAt': { $gte: start, $lt: end } }).select('status reviewer rounds').lean(),
    ProjectTask.find({ owner, kind: 'bug', status: 'done', assignee: { $in: employees }, doneAt: { $gte: start, $lt: end } }).select('assignee doneAt').lean(),
  ]);
  const rounds = dueRounds(reviews, todayKey()).filter((x) => inMonth(x.askedAt));
  return Object.fromEntries(employees.map((id) => {
    const mine = logins.filter((u) => String(u.employee) === String(id)).map((u) => String(u._id));
    // Whoever was asked is measured, unless somebody else stepped in before it was late.
    const asked = rounds.filter((x) => mine.includes(String(x.reviewer)) && (!x.by || mine.includes(String(x.by)) || !onTime(x)));
    return [String(id), {
      reviewsOnTime: share(asked.filter((x) => x.answeredAt && onTime(x)).length, asked.length),
      reviewsDone: rounds.filter((x) => x.by && mine.includes(String(x.by))).length,
      bugsFixed: fixed.filter((t) => String(t.assignee) === String(id) && inMonth(t.doneAt)).length,
    }];
  }));
}

module.exports = { FIGURES, developmentFigures, measureDevelopers };
