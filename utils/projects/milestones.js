// The milestone tracker: every milestone of the projects somebody follows. BD also sees what the client pays for each.
const ProjectTask = require('../../models/ProjectTask');
const { stagesOf } = require('../bd/stages');
const { projectRows, slim } = require('./rows');

const sameId = (a, b) => String(a) === String(b);
const payment = ({ _id, title, amount, currency, state, late, due }) => ({ _id, title, amount, currency, state, late, due });

async function milestoneTracker(owner, filter, { money = false } = {}) {
  const projects = await projectRows(filter);
  const ids = projects.map((p) => p._id);
  const [tasks, stages] = await Promise.all([
    ProjectTask.find({ project: { $in: ids }, milestone: { $ne: null } }).select('milestone status').lean(),
    money ? stagesOf(owner, ids) : [],
  ]);
  return projects.map((p) => {
    const paid = stages.filter((s) => sameId(s.project._id, p._id));
    return {
      ...slim(p),
      // What the client still has to send.
      waitingFor: (p.plan?.materials || []).filter((m) => !m.doneOn).map((m) => m.title),
      milestones: [...(p.plan?.milestones || [])].sort((a, b) => a.due.localeCompare(b.due)).map((m) => {
        const own = tasks.filter((t) => sameId(t.milestone, m._id));
        return {
          _id: m._id, title: m.title, startOn: m.startOn, planned: m.planned || m.due, due: m.due, doneOn: m.doneOn, blocker: m.blocker, note: m.note,
          started: own.some((t) => t.status !== 'todo'),
          percent: m.doneOn ? 100 : own.length ? Math.round((own.filter((t) => t.status === 'done').length / own.length) * 100) : null,
          ...(money && { payments: paid.filter((s) => s.milestone && sameId(s.milestone._id, m._id)).map(payment) }),
        };
      }),
      // Weeks of hours, and other payments that wait for no milestone.
      ...(money && { otherPayments: paid.filter((s) => !s.milestone).map(payment) }),
    };
  });
}

module.exports = { milestoneTracker };
