// The figures the project team is measured on, worked out from plans, tasks and time logs.
const ChangeRequest = require('../../models/ChangeRequest');
const Employee = require('../../models/Employee');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const ProjectUpdate = require('../../models/ProjectUpdate');
const TimeLog = require('../../models/TimeLog');
const { addDays, addMonths, todayKey } = require('../calendar');
const { monthlyTimesheet } = require('../timesheet');

const FIGURES = [
  { key: 'projectsOnTime', label: 'Projects delivered on time', unit: '%', better: 'higher', about: 'By the deadline, including days the client agreed to in a change' },
  { key: 'milestonesOnTime', label: 'Milestones on time', unit: '%', better: 'higher', about: 'Measured against the date that was first agreed' },
  { key: 'tasksOnTime', label: 'Tasks on time', unit: '%', better: 'higher', about: 'Handed in by their due date' },
  { key: 'firstTime', label: 'Accepted the first time', unit: '%', better: 'higher', about: 'Finished tasks that a check never sent back' },
  { key: 'hoursUsed', label: 'Hours used against estimates', unit: '%', better: 'lower', about: '100% means the work took exactly as long as estimated' },
  { key: 'utilisation', label: 'Time spent on projects', unit: '%', better: 'higher', about: 'Last month: hours logged, compared with the hours developers were expected to work' },
  { key: 'bugsAfter', label: 'Bugs after delivery', unit: 'per project', better: 'lower', about: 'Reported on projects that were already delivered' },
  { key: 'clientRating', label: 'Client rating', unit: 'of 5', better: 'higher', about: 'Given when they accept the project' },
  { key: 'updatesSent', label: 'Weekly client updates sent', unit: '%', better: 'higher', target: 100, about: 'Over the last four full weeks, for projects that have a plan' },
  { key: 'changesAgreed', label: 'Changes the client agreed to', unit: '%', better: 'higher', about: 'Of the change requests the client answered' },
];

const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const mean = (list) => (list.length ? Math.round((list.reduce((s, n) => s + n, 0) / list.length) * 10) / 10 : null);
const COUNTED = { $nin: ['draft', 'rejected'] }; // time logs that count as work

// Both days included, in the company's own time zone.
const between = (from, to) => (date) => !!date && todayKey(date) >= from && todayKey(date) <= to;
const around = (from, to) => ({ $gte: new Date(`${addDays(from, -1)}T00:00:00Z`), $lte: new Date(`${addDays(to, 2)}T00:00:00Z`) });
const daysOfLogs = (from, to) => ({ $gte: new Date(`${from}T00:00:00.000Z`), $lt: new Date(`${addDays(to, 1)}T00:00:00.000Z`) });

// What a set of tasks says about the work: `open` are tasks that were due in the same period and are not handed in.
function measureTasks(done, lateOpen, hoursOf) {
  const dated = done.filter((t) => t.due);
  const estimated = done.filter((t) => t.estimateHours > 0 && hoursOf[t._id] > 0);
  const due = dated.length + lateOpen.length;
  return {
    tasksDone: [done.length, done.length],
    tasksOnTime: [share(dated.filter((t) => todayKey(t.submittedAt || t.doneAt) <= t.due).length, due), due],
    firstTime: [share(done.filter((t) => !t.returned).length, done.length), done.length],
    hoursUsed: [share(estimated.reduce((s, t) => s + hoursOf[t._id], 0), estimated.reduce((s, t) => s + t.estimateHours, 0)), estimated.length],
  };
}

async function tasksBetween(filter, from, to) {
  const [finished, late] = await Promise.all([
    ProjectTask.find({ ...filter, status: 'done', doneAt: around(from, to) }).select('assignee due submittedAt doneAt returned estimateHours').lean(),
    ProjectTask.find({ ...filter, status: { $in: ['todo', 'in_progress'] }, due: { $gte: from, $lte: to, $lt: todayKey() } }).select('assignee').lean(),
  ]);
  const done = finished.filter((t) => between(from, to)(t.doneAt));
  const logs = await TimeLog.aggregate([{ $match: { task: { $in: done.map((t) => t._id) }, status: COUNTED } }, { $group: { _id: '$task', hours: { $sum: '$hours' } } }]);
  return { done, late, hoursOf: Object.fromEntries(logs.map((l) => [l._id, l.hours])) };
}

// The same figures for each person, for their manager's monthly review. Returns { [employee id]: { tasksDone, ... } }.
async function measurePeople(owner, employees, from, to) {
  const [{ done, late, hoursOf }, hours] = await Promise.all([
    tasksBetween({ owner, assignee: { $in: employees } }, from, to),
    TimeLog.aggregate([{ $match: { owner, employee: { $in: employees }, status: COUNTED, date: daysOfLogs(from, to) } }, { $group: { _id: '$employee', hours: { $sum: '$hours' } } }]),
  ]);
  return Object.fromEntries(employees.map((id) => {
    const mine = (t) => String(t.assignee) === String(id);
    const values = measureTasks(done.filter(mine), late.filter(mine), hoursOf);
    const logged = Math.round((hours.find((h) => String(h._id) === String(id))?.hours || 0) * 10) / 10;
    return [String(id), { ...Object.fromEntries(Object.entries(values).map(([k, [value]]) => [k, value])), hours: logged }];
  }));
}

const lastMonthOf = (today) => addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);

// Hours logged last month against the hours that were expected. Without a shift a day counts as eight hours.
async function utilisation(owner, people) {
  const month = lastMonthOf(todayKey());
  const end = addDays(addMonths(`${month}-01`, 1), -1);
  const logs = await TimeLog.aggregate([{ $match: { owner, employee: { $in: people.map((p) => p._id) }, status: COUNTED, date: daysOfLogs(`${month}-01`, end) } }, { $group: { _id: '$employee', hours: { $sum: '$hours' } } }]);
  if (!logs.length) return [null, 0];
  const sheets = await Promise.all(people.map((p) => monthlyTimesheet(p, month)));
  const expected = sheets.reduce((s, { days, summary }) => s + (summary.expectedMinutes ?? days.filter((d) => d.isWorkingDay && d.status !== 'leave').length * 480) / 60, 0);
  return [share(logs.reduce((s, l) => s + l.hours, 0), expected), people.length];
}

// The four full weeks before this one, Monday to Sunday.
function fullWeeks(today) {
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  return [4, 3, 2, 1].map((n) => ({ from: addDays(monday, -7 * n), to: addDays(monday, -7 * n + 6) }));
}

// `filter` says which projects count: all of them, or those of one project manager.
async function deliveryFigures(owner, filter) {
  const today = todayKey();
  const from = addMonths(today, -12);
  const projects = await Project.find(filter).select('status deliveryStage').lean();
  const ids = projects.map((p) => p._id);
  const weeks = fullWeeks(today);
  const [plans, tasks, bugs, changes, updates, assignees] = await Promise.all([
    ProjectPlan.find({ project: { $in: ids } }).select('project milestones deliveredOn deliveredLate rating createdAt').lean(),
    tasksBetween({ project: { $in: ids } }, from, today),
    ProjectTask.find({ project: { $in: ids }, kind: 'bug', createdAt: { $gte: new Date(from) } }).select('project createdAt').lean(),
    ChangeRequest.find({ project: { $in: ids }, status: { $in: ['accepted', 'declined'] }, answeredAt: { $gte: new Date(from) } }).select('status').lean(),
    ProjectUpdate.find({ project: { $in: ids }, day: { $gte: weeks[0].from } }).select('project day').lean(),
    ProjectTask.distinct('assignee', { project: { $in: ids }, assignee: { $ne: null } }),
  ]);
  const delivered = plans.filter((p) => p.deliveredOn >= from);
  const withDeadline = delivered.filter((p) => p.deliveredLate !== null);
  const milestones = plans.flatMap((p) => p.milestones).filter((m) => m.planned >= from && (m.doneOn || m.planned < today));
  const after = bugs.filter((b) => { const plan = delivered.find((p) => String(p.project) === String(b.project)); return plan && todayKey(b.createdAt) > plan.deliveredOn; });
  const rated = delivered.filter((p) => p.rating);
  // A project counts for a week when its plan existed before the week began and it was still being built.
  const running = weeks.flatMap((w) => plans
    .filter((p) => p.milestones.length && todayKey(p.createdAt) < w.from && projects.find((x) => String(x._id) === String(p.project))?.status === 'active' && !(p.deliveredOn && p.deliveredOn <= w.to))
    .map((p) => updates.some((u) => String(u.project) === String(p.project) && u.day >= w.from && u.day <= w.to)));
  const people = await Employee.find({ _id: { $in: assignees }, status: 'active' }).select('employeeName designation owner shift dateOfJoining').sort('employeeName').lean();
  const month = `${today.slice(0, 7)}-01`;
  const [use, measured] = await Promise.all([utilisation(owner, people), measurePeople(owner, people.map((p) => p._id), month, today)]);
  const work = measureTasks(tasks.done, tasks.late, tasks.hoursOf);

  return {
    from,
    values: {
      projectsOnTime: [share(withDeadline.filter((p) => !p.deliveredLate).length, withDeadline.length), withDeadline.length],
      milestonesOnTime: [share(milestones.filter((m) => m.doneOn && m.doneOn <= m.planned).length, milestones.length), milestones.length],
      tasksOnTime: work.tasksOnTime,
      firstTime: work.firstTime,
      hoursUsed: work.hoursUsed,
      utilisation: use,
      bugsAfter: [delivered.length ? Math.round((after.length / delivered.length) * 10) / 10 : null, delivered.length],
      clientRating: [mean(rated.map((p) => p.rating)), rated.length],
      updatesSent: [share(running.filter(Boolean).length, running.length), running.length],
      changesAgreed: [share(changes.filter((c) => c.status === 'accepted').length, changes.length), changes.length],
    },
    people: people.map((p) => ({ _id: p._id, name: p.employeeName, designation: p.designation, ...measured[p._id] })),
  };
}

module.exports = { COUNTED, FIGURES, deliveryFigures, measurePeople };
