// Looks every few minutes for tickets that became late and for plans whose hours are used up. Each is told once.
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const SupportTicket = require('../../models/SupportTicket');
const { todayKey } = require('../calendar');
const { hoursUsed, ticketEvent } = require('./events');
const { hoursThisMonth, openTickets } = require('./tickets');

const EVERY = 2 * 60000;

async function lateTickets() {
  for (const owner of await SupportTicket.distinct('owner', { status: { $in: ['new', 'in_progress'] } })) {
    for (const t of (await openTickets(owner, {})).filter((x) => x.clock.late && !x.told?.[x.clock.what])) {
      const { what } = t.clock;
      const first = await SupportTicket.updateOne({ _id: t._id, status: t.status, [`told.${what}`]: null }, { $set: { [`told.${what}`]: new Date() } }, { timestamps: false });
      if (first.modifiedCount) ticketEvent(`${what}_late`, t, t.project);
    }
  }
}

async function usedUp() {
  const today = todayKey();
  const month = today.slice(0, 7);
  const plans = await ProjectPlan.find({ supportUntil: { $gte: today }, 'support.hours': { $gt: 0 }, 'support.toldMonth': { $ne: month } }).select('owner project support.hours').lean();
  if (!plans.length) return;
  const used = await hoursThisMonth(plans.map((p) => p.project));
  for (const plan of plans.filter((p) => (used.get(String(p.project)) || 0) >= p.support.hours)) {
    const first = await ProjectPlan.updateOne({ _id: plan._id, 'support.toldMonth': { $ne: month } }, { $set: { 'support.toldMonth': month } }, { timestamps: false });
    if (first.modifiedCount) hoursUsed(plan.owner, await Project.findById(plan.project).select('name projectManagers bd').lean(), plan.support.hours);
  }
}

const look = () => Promise.all([lateTickets(), usedUp()]).catch((err) => console.error('Client support:', err));
const start = () => setInterval(look, EVERY).unref();

module.exports = { look, start };
