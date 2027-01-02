// Finds the work that gives points, in the records people make anyway. Nobody has to report anything twice.
const Attendance = require('../../models/Attendance');
const AttendanceCorrection = require('../../models/AttendanceCorrection');
const BugReport = require('../../models/BugReport');
const CodeReview = require('../../models/CodeReview');
const DeskRequest = require('../../models/DeskRequest');
const DeveloperSkill = require('../../models/DeveloperSkill');
const ExpenseRequest = require('../../models/ExpenseRequest');
const Journey = require('../../models/Journey');
const Lead = require('../../models/Lead');
const LeaveRequest = require('../../models/LeaveRequest');
const MonthClose = require('../../models/MonthClose');
const PayrollRequest = require('../../models/PayrollRequest');
const PayrollRun = require('../../models/PayrollRun');
const PerformanceReview = require('../../models/PerformanceReview');
const Policy = require('../../models/Policy');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const Recognition = require('../../models/Recognition');
const Shift = require('../../models/Shift');
const Task = require('../../models/Task');
const { addDays, addMonths, companyTimeToDate, todayKey, workingDays } = require('../calendar');
const { withScore } = require('../performance');
const { holidaysBetween } = require('../holidays');
const { workingDaysOf } = require('../shifts');
const { questFor } = require('./rules');

const DAY = 24 * 60 * 60 * 1000;
const dayOf = (at) => (typeof at === 'string' ? at : todayKey(at));
const mondayOf = (day) => addDays(day, -((new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7));
const lastDayOf = (month) => addDays(addMonths(`${month}-01`, 1), -1);
const within = (from, to) => (at) => !!at && dayOf(at) >= from && dayOf(at) <= to;

// Everything that gives points between two days, as { person, rule, day, text }.
async function workBetween(owner, people, from, to) {
  const at = { $gte: companyTimeToDate(`${from}T00:00:00`), $lt: companyTimeToDate(`${addDays(to, 1)}T00:00:00`) };
  const on = { $gte: from, $lte: to };
  const inside = within(from, to);
  const byUser = new Map(people.filter((p) => p.user).map((p) => [String(p.user), p]));
  const byPerson = new Map(people.map((p) => [String(p._id), p]));
  const events = [];
  const give = (person, rule, day, text) => person && events.push({ person: String(person._id), rule, day: dayOf(day), text });
  const user = (id, ...rest) => give(byUser.get(String(id)), ...rest);
  const person = (id, ...rest) => give(byPerson.get(String(id)), ...rest);
  const answered = { owner, 'steps.at': at };

  const [work, tasks, reviews, bugs, steps, closes, runs, policies, wins, leads, plans, kpis, skills, notes, desk, ...asked] = await Promise.all([
    ProjectTask.find({ owner, status: 'done', doneAt: at, assignee: { $ne: null } }).select('title kind assignee createdBy due submittedAt doneAt returned').lean(),
    Task.find({ owner, status: { $in: ['done', 'approved', 'rejected'] }, closedAt: at }).select('title kind closedBy closedAt dueDate createdAt').lean(),
    CodeReview.find({ owner, 'rounds.answeredAt': at }).select('title author rounds').lean(),
    BugReport.find({ owner, $or: [{ createdAt: at }, { 'retests.at': at }] }).select('foundBy reportedBy createdAt retests').populate('task', 'title').lean(),
    Journey.find({ owner, 'steps.doneAt': at }).select('steps').lean(),
    MonthClose.find({ owner, status: 'closed', closedAt: at }).select('month sentBy closedBy closedAt').lean(),
    PayrollRun.find({ owner, status: { $in: ['approved', 'paid'] }, approvedAt: at }).select('month createdBy approvedAt').lean(),
    Policy.find({ owner, 'current.publishedAt': at }).select('current.title current.publishedAt draftBy current.publishedBy').lean(),
    Lead.find({ owner, status: 'won', closedOn: on }).select('clientName bd closedOn').lean(),
    Lead.find({ owner, repliedOn: on, proposal: { $ne: null } }).select('clientName bd repliedOn').lean(),
    ProjectPlan.find({ owner, 'milestones.doneOn': on }).select('milestones').lean(),
    PerformanceReview.find({ owner, createdAt: at }).lean(),
    DeveloperSkill.find({ owner, confirmedOn: on }).select('name employee confirmedOn').lean(),
    Recognition.find({ owner, status: 'confirmed', answeredOn: on }).populate('by', 'name').lean(),
    DeskRequest.find({ owner, askedBy: 'employee', createdAt: { $gte: new Date(at.$gte - DAY), $lt: at.$lt } }).select('title employee messages createdAt').lean(),
    LeaveRequest.find(answered).select('steps createdAt').lean(),
    ExpenseRequest.find(answered).select('steps createdAt').lean(),
    AttendanceCorrection.find(answered).select('steps createdAt').lean(),
    PayrollRequest.find(answered).select('steps createdAt').lean(),
  ]);

  for (const t of work) {
    const who = byPerson.get(String(t.assignee));
    // Managers finish their own tasks themselves, so what they gave themselves does not count.
    if (!who || (who.user && String(t.createdBy) === String(who.user) && !['developer', 'employee', 'bd'].includes(who.role))) continue;
    give(who, 'task', t.doneAt, `Accepted: ${t.title}`);
    if (t.due && dayOf(t.submittedAt || t.doneAt) <= t.due) give(who, 'due', t.doneAt, `Handed in on time: ${t.title}`);
    if (t.kind === 'bug') give(who, 'bug', t.doneAt, `Bug fixed: ${t.title}`);
    else if (!t.returned) give(who, 'first', t.doneAt, `Accepted the first time: ${t.title}`);
  }
  for (const t of tasks) {
    if (t.kind === 'approval') {
      if (t.closedAt - t.createdAt <= DAY) user(t.closedBy, 'answer', t.closedAt, `Answered within a day: ${t.title}`);
    } else if (t.status === 'done') {
      user(t.closedBy, 'task', t.closedAt, `Done: ${t.title}`);
      if (t.dueDate && dayOf(t.closedAt) <= t.dueDate) user(t.closedBy, 'due', t.closedAt, `On time: ${t.title}`);
    }
  }
  for (const r of reviews) for (const round of r.rounds) if (inside(round.answeredAt) && String(round.by) !== String(r.author)) user(round.by, 'review', round.answeredAt, `Reviewed: ${r.title}`);
  for (const b of bugs) {
    if (inside(b.createdAt) && ['testing', 'team'].includes(b.foundBy)) user(b.reportedBy, 'found', b.createdAt, `Bug found: ${b.task?.title || 'a bug'}`);
    for (const t of b.retests) if (inside(t.at)) user(t.by, 'review', t.at, `Tested again: ${b.task?.title || 'a bug'}`);
  }
  for (const j of steps) for (const s of j.steps) {
    if (!inside(s.doneAt)) continue;
    user(s.doneBy, 'task', s.doneAt, `Done: ${s.title}`);
    if (s.due && dayOf(s.doneAt) <= s.due) user(s.doneBy, 'due', s.doneAt, `On time: ${s.title}`);
  }
  for (const c of closes) for (const id of new Set([c.sentBy, c.closedBy].filter(Boolean).map(String))) user(id, 'company', c.closedAt, `${c.month} closed with every step done`);
  for (const r of runs) user(r.createdBy, 'task', r.approvedAt, `Salaries prepared: ${r.month}`);
  for (const p of policies) user(p.draftBy || p.current.publishedBy, 'task', p.current.publishedAt, `Policy published: ${p.current.title}`);
  for (const l of wins) user(l.bd, 'deal', l.closedOn, `Deal won: ${l.clientName}`);
  for (const l of leads) user(l.bd, 'lead', l.repliedOn, `A client answered: ${l.clientName}`);
  for (const p of plans) for (const m of p.milestones) if (inside(m.doneOn)) user(m.doneBy, 'mile', m.doneOn, `Milestone finished: ${m.title}`);
  for (const r of kpis) {
    const own = byPerson.get(String(r.employee));
    if (withScore(r).score >= 80 && String(own?.user) !== String(r.reviewedBy)) give(own, 'kpi', r.createdAt, `Monthly review of 80% or more: ${r.month}`);
  }
  for (const s of skills) person(s.employee, 'skill', s.confirmedOn, `New skill: ${s.name}`);
  for (const n of notes) person(n.person, n.kind, n.answeredOn, n.kind === 'thanks' ? `Thanks from ${n.by?.name || 'a colleague'}: ${n.text}` : n.text);
  for (const list of asked) for (const doc of list) for (const [i, step] of doc.steps.entries()) {
    // Each step has a day, counted from the moment the one before it was answered.
    const since = i ? doc.steps[i - 1].at || doc.createdAt : doc.createdAt;
    if (inside(step.at) && step.at - since <= DAY) user(step.by, 'answer', step.at, 'Request answered within a day');
  }
  for (const d of desk) {
    const first = d.messages.find((m) => m.side === 'staff');
    if (inside(first?.at) && first.at - d.createdAt <= DAY) user(first.by, 'answer', first.at, `Answered within a day: ${d.title}`);
  }
  return events;
}

// The goal of every week, reached by one person or by everybody together.
function addGoals(events, people, teamGoal) {
  const weeks = new Map();
  for (const e of [...events].sort((a, b) => a.day.localeCompare(b.day))) {
    const week = mondayOf(e.day);
    if (!weeks.has(week)) weeks.set(week, []);
    weeks.get(week).push(e);
  }
  const more = [];
  for (const list of weeks.values()) {
    const team = list.filter((e) => e.rule === 'task')[teamGoal - 1];
    for (const p of people) {
      const [rule, count, part] = questFor(p.role);
      const own = list.filter((e) => e.person === String(p._id) && e.rule === rule)[count - 1];
      if (own) more.push({ person: String(p._id), rule: 'quest', part, day: own.day, text: 'Weekly goal reached' });
      if (team) more.push({ person: String(p._id), rule: 'team', day: team.day, text: `Team goal: ${teamGoal} pieces of work finished` });
    }
  }
  return [...events, ...more];
}

// The days somebody was expected, and how many of them were on time. Approved leave is left out.
async function attendanceOf(owner, people, month, today) {
  const [first, last] = [`${month}-01`, lastDayOf(month)];
  const ids = people.filter((p) => p.employee).map((p) => p._id);
  const [rows, shifts, leaves, holidays] = await Promise.all([
    Attendance.find({ owner, employee: { $in: ids }, date: { $gte: first, $lte: last } }).select('employee date status').lean(),
    Shift.find({ owner }).select('workingDays isDefault').lean(),
    LeaveRequest.find({ owner, status: 'approved', employee: { $in: ids }, startDate: { $lte: last }, endDate: { $gte: first } }).select('employee startDate endDate').lean(),
    holidaysBetween(owner, first, last),
  ]);
  const standard = shifts.find((s) => s.isDefault);
  return new Map(people.map((p) => {
    const id = String(p._id);
    const all = workingDays(first, last, workingDaysOf(shifts.find((s) => String(s._id) === String(p.employee?.shift)) || standard)).filter((d) => !holidays.has(d));
    const mine = rows.filter((r) => String(r.employee) === id);
    const away = leaves.filter((l) => String(l.employee) === id);
    const off = (d) => away.some((l) => l.startDate <= d && l.endDate >= d) || mine.some((r) => r.date === d && r.status === 'leave');
    const joined = p.employee?.dateOfJoining ? dayOf(p.employee.dateOfJoining) : '';
    const expected = all.filter((d) => d >= joined && !off(d));
    const worth = { present: 1, late: 0.5, half_day: 0.5 };
    const onTime = mine.filter((r) => r.date <= today && expected.includes(r.date)).reduce((n, r) => n + (worth[r.status] || 0), 0);
    // Without one record in the month, nobody writes this person's attendance down.
    return [id, { days: all.length, expected: expected.length, onTime, recorded: mine.some((r) => r.status !== 'leave') }];
  }));
}

module.exports = { mondayOf, lastDayOf, workBetween, addGoals, attendanceOf };
