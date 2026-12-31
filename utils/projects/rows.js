// The list of projects with what a manager wants to see at a glance.
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const ProjectUpdate = require('../../models/ProjectUpdate');
const Project = require('../../models/Project');
const { addDays, todayKey } = require('../calendar');
const { SAFE_FIELDS } = require('./access');
const { FINISHED, keyOf } = require('./progress');
const { reviewState } = require('./sheet');

async function projectRows(filter) {
  const today = todayKey();
  const projects = await Project.find(filter).select(SAFE_FIELDS).populate('projectManagers bd', 'name').sort('-createdAt').lean();
  const ids = projects.map((p) => p._id);
  const [plans, tasks, updates] = await Promise.all([
    ProjectPlan.find({ project: { $in: ids } }).lean(),
    ProjectTask.find({ project: { $in: ids }, status: { $ne: 'done' } }).select('project title status due blocked assignee').populate('assignee', 'employeeName').lean(),
    ProjectUpdate.aggregate([{ $match: { project: { $in: ids } } }, { $group: { _id: '$project', day: { $max: '$day' } } }]),
  ]);
  return projects.map((p) => {
    const of = (x) => String(x.project) === String(p._id);
    const plan = plans.find(of);
    const open = tasks.filter(of);
    const delivered = FINISHED.includes(p.deliveryStage);
    const next = plan?.milestones.filter((m) => !m.doneOn).sort((a, b) => a.due.localeCompare(b.due))[0];
    const deadline = keyOf(p.deadline);
    const lastUpdate = updates.find((u) => String(u._id) === String(p._id))?.day || null;
    return {
      ...p,
      deadline,
      late: p.status === 'active' && !delivered && !!deadline && deadline < today,
      delivered,
      review: reviewState(plan),
      planned: !!plan?.milestones.length,
      open: open.length,
      overdue: open.filter((t) => t.due && t.due < today && t.status !== 'review').length,
      nextMilestone: next ? { title: next.title, due: next.due, late: next.due < today } : null,
      lastUpdate,
      plan,
      tasks: open,
      updateDue: p.status === 'active' && !delivered && !!plan?.milestones.length && (lastUpdate || keyOf(plan.createdAt)) <= addDays(today, -7),
    };
  });
}

// The plan and the tasks are only there to work things out from.
const slim = ({ plan, tasks, ...row }) => row;

module.exports = { projectRows, slim };
