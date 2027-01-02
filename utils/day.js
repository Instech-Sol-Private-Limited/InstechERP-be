// What waits for one person today. The morning summary sends it, and the number beside Approvals comes from here.
const Attendance = require('../models/Attendance');
const Candidate = require('../models/Candidate');
const CodeReview = require('../models/CodeReview');
const Employee = require('../models/Employee');
const LeaveRequest = require('../models/LeaveRequest');
const Meeting = require('../models/Meeting');
const ProjectTask = require('../models/ProjectTask');
const Task = require('../models/Task');
const { MODELS, adoptOldLeave, answering, isWaitingFor } = require('./approvals');
const { accountsWaitingFor } = require('./accounts/waiting');
const { todoFor } = require('./bd/today');
const { TIME_ZONE, addDays, companyTimeToDate, todayKey } = require('./calendar');
const { dataWaitingFor } = require('./data/requests');
const { developmentWaitingFor } = require('./development/waiting');
const { hrWaitingFor } = require('./hr/waiting');
const { projectsWaitingFor } = require('./projects/waiting');
const { isPortalRole } = require('./roles');

// How many requests, bills, policies and so on wait for an answer from this person.
async function waitingCount(user, owner) {
  if (isPortalRole(user.role)) return 0;
  await adoptOldLeave(owner);
  const [staff, others, ...requests] = await Promise.all([
    answering(owner),
    Promise.all([hrWaitingFor, accountsWaitingFor, projectsWaitingFor, developmentWaitingFor, dataWaitingFor].map((waiting) => waiting(user, owner))),
    ...Object.values(MODELS).map((Model) => Model.find({ owner, status: 'pending' }).populate('employee', 'manager').lean()),
  ]);
  return others.flat().length + requests.flat().filter((r) => isWaitingFor(user, r, r.employee, staff)).length;
}

const clock = (date) => new Date(date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE });
const some = (names, max = 3) => (names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', '));
const line = (count, one, many, names) => ({ short: `${count} ${count === 1 ? one : many}`, text: `${count} ${count === 1 ? one : many}${names?.length ? `: ${some(names)}` : ''}` });

async function isAway(employee, today) {
  if (!employee) return false;
  return !!(await LeaveRequest.exists({ employee, status: 'approved', startDate: { $lte: today }, endDate: { $gte: today } })) || !!(await Attendance.exists({ employee, date: today, status: 'leave' }));
}

// The most urgent first. Empty when nothing waits, or when they are on leave. No amounts, because it can go out by email.
async function dayOf(user, owner) {
  const today = todayKey();
  if (await isAway(user.employee, today)) return [];
  const from = companyTimeToDate(`${today}T00:00:00`);
  const onDay = { $gte: from, $lt: new Date(from.getTime() + 86400000) };
  const [waiting, meetings, candidates, tasks, work, reviews, bd] = await Promise.all([
    waitingCount(user, owner),
    Meeting.find({ owner, status: 'booked', start: onDay, ...(user.role !== 'superadmin' && { by: user._id }) }).select('title start').sort('start').lean(),
    Candidate.find({ owner, stage: { $nin: ['hired', 'rejected', 'withdrawn'] }, interviews: { $elemMatch: { status: 'planned', at: onDay, interviewers: user._id } } }).select('name interviews').lean(),
    Task.find({ owner, status: 'open', assignees: user._id, dueDate: { $gt: '', $lte: today } }).select('title').sort('dueDate').lean(),
    user.employee ? ProjectTask.find({ owner, assignee: user.employee, status: { $in: ['todo', 'in_progress'] }, due: { $ne: null, $lte: addDays(today, 1) } }).select('title due').populate('project', 'status').sort('due').lean() : [],
    CodeReview.find({ owner, reviewer: user._id, status: 'waiting' }).select('title').lean(),
    ['bd', 'bd_manager'].includes(user.role) ? todoFor({ user, companyOwnerId: owner }) : { items: [] },
  ]);
  const interviews = candidates.flatMap((c) => c.interviews.filter((i) => i.status === 'planned' && i.at >= onDay.$gte && i.at < onDay.$lt && i.interviewers.some((u) => String(u) === String(user._id))).map((i) => `${c.name} at ${clock(i.at)}`));
  const mine = work.filter((t) => t.project?.status === 'active');
  const now = mine.filter((t) => t.due <= today);
  const tomorrow = mine.filter((t) => t.due > today);
  const titles = (rows) => rows.map((r) => r.title);
  return [
    meetings.length && line(meetings.length, 'meeting today', 'meetings today', meetings.map((m) => `${m.title} at ${clock(m.start)}`)),
    interviews.length && line(interviews.length, 'interview today', 'interviews today', interviews),
    waiting && line(waiting, 'approval waits for your answer', 'approvals wait for your answer'),
    now.length && line(now.length, 'project task due today or late', 'project tasks due today or late', titles(now)),
    tasks.length && line(tasks.length, 'to-do due today or late', 'to-dos due today or late', titles(tasks)),
    reviews.length && line(reviews.length, 'code review to do', 'code reviews to do', titles(reviews)),
    bd.items.length && line(bd.items.length, 'thing to do for your clients', 'things to do for your clients', titles(bd.items)),
    tomorrow.length && line(tomorrow.length, 'project task due tomorrow', 'project tasks due tomorrow', titles(tomorrow)),
  ].filter(Boolean);
}

module.exports = { dayOf, waitingCount };
