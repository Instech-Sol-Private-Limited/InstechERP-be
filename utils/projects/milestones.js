// The milestone tracker: every milestone of every project, with its dates and what holds it up. No prices.
const ProjectTask = require('../../models/ProjectTask');
const { todayKey } = require('../calendar');
const { projectRows } = require('./rows');

// done, done_late, blocked, late, in_progress or not_started
function stateOf(m, tasks, today) {
  if (m.doneOn) return m.planned && m.doneOn > m.planned ? 'done_late' : 'done';
  if (m.blocker) return 'blocked';
  if (m.due < today) return 'late';
  if ((m.startOn && m.startOn <= today) || tasks.some((t) => t.status !== 'todo')) return 'in_progress';
  return 'not_started';
}

async function milestoneTracker(filter) {
  const today = todayKey();
  const projects = await projectRows(filter);
  const tasks = await ProjectTask.find({ project: { $in: projects.map((p) => p._id) }, milestone: { $ne: null } }).select('milestone status').lean();
  return projects.map(({ plan, tasks: open, ...p }) => ({
    ...p,
    deliveredOn: plan?.deliveredOn || null,
    acceptedOn: plan?.acceptedOn || null,
    rating: plan?.rating || null,
    // What the client still has to send.
    waitingFor: (plan?.materials || []).filter((m) => !m.doneOn).map(({ _id, title, due }) => ({ _id, title, due })),
    milestones: [...(plan?.milestones || [])].sort((a, b) => a.due.localeCompare(b.due)).map((m) => {
      const own = tasks.filter((t) => String(t.milestone) === String(m._id));
      return {
        _id: m._id, title: m.title, startOn: m.startOn, planned: m.planned || m.due, due: m.due, doneOn: m.doneOn, revisedOn: m.revisedOn, blocker: m.blocker, note: m.note,
        percent: m.doneOn ? 100 : own.length ? Math.round((own.filter((t) => t.status === 'done').length / own.length) * 100) : null,
        state: stateOf(m, own, today),
      };
    }),
  }));
}

module.exports = { milestoneTracker };
