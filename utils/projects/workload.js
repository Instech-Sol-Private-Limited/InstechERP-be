// How full everyone's next two weeks are: the hours their open tasks still need, against the hours they will be at work.
const Employee = require('../../models/Employee');
const LeaveRequest = require('../../models/LeaveRequest');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectTask = require('../../models/ProjectTask');
const TimeLog = require('../../models/TimeLog');
const { addDays, todayKey } = require('../calendar');
const { daysAtWork } = require('../holidays');
const { shiftFor, shiftLength } = require('../shifts');
const { COUNTED } = require('./metrics');

const DAYS = 14;
const round = (n) => Math.round(n * 10) / 10;

// `who` is a filter on employees. Tasks of every project count, or a shared developer would look free.
// `visible` are the projects whose names this reader may see.
async function workload(owner, who, visible) {
  const today = todayKey();
  const until = addDays(today, DAYS - 1);
  const people = await Employee.find({ $and: [{ owner, status: 'active' }, who] }).select('employeeName designation designationRef owner shift').populate('designationRef', 'work').sort('employeeName').lean();
  const ids = people.map((p) => p._id);
  const [tasks, assignments, leaves] = await Promise.all([
    ProjectTask.find({ owner, assignee: { $in: ids }, status: { $ne: 'done' } }).select('title project assignee due estimateHours status blocked priority').populate('project', 'name status').sort('due').lean(),
    ProjectAssignment.find({ owner, employee: { $in: ids }, status: 'active' }).select('employee project allocationPercent').populate('project', 'name status').lean(),
    LeaveRequest.find({ owner, employee: { $in: ids }, status: 'approved', startDate: { $lte: until }, endDate: { $gte: today } }).select('employee startDate endDate').lean(),
  ]);
  const active = tasks.filter((t) => t.project?.status === 'active');
  const logged = Object.fromEntries((await TimeLog.aggregate([{ $match: { task: { $in: active.map((t) => t._id) }, status: COUNTED } }, { $group: { _id: '$task', hours: { $sum: '$hours' } } }])).map((l) => [l._id, l.hours]));
  const canSee = new Set(visible.map(String));

  const rows = await Promise.all(people.map(async (p) => {
    const mine = (x) => String(x.assignee || x.employee) === String(p._id);
    const shift = await shiftFor(p);
    const away = leaves.filter(mine);
    const scheduled = await daysAtWork(owner, shift, today, until);
    const days = scheduled.filter((d) => !away.some((l) => l.startDate <= d && l.endDate >= d));
    const capacity = days.length * (shift ? shiftLength(shift) / 60 : 8);
    const open = active.filter(mine);
    // Work that is waiting for a check needs no more of their time.
    const ahead = open.filter((t) => t.status !== 'review' && (!t.due || t.due <= until));
    const needed = ahead.reduce((s, t) => s + Math.max((t.estimateHours || 0) - (logged[t._id] || 0), 0), 0);
    const projects = assignments.filter((a) => mine(a) && a.project?.status === 'active');
    return {
      _id: p._id,
      name: p.employeeName,
      designation: p.designation,
      work: p.designationRef?.work || [],
      share: projects.reduce((s, a) => s + (a.allocationPercent || 0), 0),
      projects: [...new Set(projects.filter((a) => canSee.has(String(a.project._id))).map((a) => a.project.name))],
      open: open.length,
      overdue: open.filter((t) => t.due && t.due < today && t.status !== 'review').length,
      blocked: open.filter((t) => t.blocked).length,
      withoutEstimate: ahead.filter((t) => !t.estimateHours).length,
      hours: round(needed),
      capacity: round(capacity),
      leaveDays: scheduled.length - days.length,
      load: capacity ? Math.round((needed / capacity) * 100) : null,
      tasks: open.filter((t) => canSee.has(String(t.project._id))).slice(0, 30).map((t) => ({ _id: t._id, title: t.title, project: t.project, due: t.due, status: t.status, blocked: t.blocked, estimateHours: t.estimateHours })),
    };
  }));
  return { from: today, until, people: rows };
}

module.exports = { workload };
