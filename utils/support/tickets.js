// Who sees which tickets, and what a support plan covers.
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const SupportTicket = require('../../models/SupportTicket');
const TimeLog = require('../../models/TimeLog');
const { addMonths, todayKey } = require('../calendar');
const { fail, followsProjects, projectFilter } = require('../projects/access');
const { COUNTED } = require('../projects/metrics');
const { FINISHED } = require('../projects/progress');
const { clockOf, officeOf, targetsOf } = require('./clock');

const OPEN = ['new', 'in_progress', 'waiting'];
// Developers only work on what they were given. Everybody who follows a project writes tickets and plans for it.
const isDeveloper = (user) => user?.role === 'developer';
const supportOnly = (req, res, next) => (followsProjects(req.user) || isDeveloper(req.user) ? next() : next(fail(403, 'Only BD, project managers and developers can open this.')));
const ticketFilter = async (req) => ({ owner: req.companyOwnerId, ...(isDeveloper(req.user) ? { assignee: req.user._id } : { project: { $in: await Project.find(await projectFilter(req)).distinct('_id') } }) });
// Projects that were handed to the client.
const DELIVERED = { status: { $ne: 'cancelled' }, $or: [{ deliveryStage: { $in: FINISHED } }, { status: 'completed' }] };

// The free time after delivery and a paid plan are the same thing with another name: `supportUntil` in the project plan.
const planOf = (plan) => (plan?.supportUntil ? { from: plan.support?.from || plan.deliveredOn || null, until: plan.supportUntil, kind: plan.support?.kind || 'free', hours: plan.support?.hours ?? null, note: plan.support?.note || '' } : null);
const plansFor = (projects) => ProjectPlan.find({ project: { $in: projects } }).select('project deliveredOn supportUntil support').lean();

// Hours on tickets this month, by project.
async function hoursThisMonth(projects, month = todayKey().slice(0, 7)) {
  const from = `${month}-01`;
  const rows = await TimeLog.aggregate([{ $match: { project: { $in: projects }, ticket: { $ne: null }, status: COUNTED, date: { $gte: new Date(from), $lt: new Date(addMonths(from, 1)) } } }, { $group: { _id: '$project', hours: { $sum: '$hours' } } }]);
  return new Map(rows.map((r) => [String(r._id), r.hours]));
}

// Why a ticket is extra work, or empty when the plan covers it.
function notCovered(ticket, plan, used) {
  if (!plan) return 'none';
  const inside = (day) => (!plan.from || day >= plan.from) && day <= plan.until;
  if (!inside(todayKey(new Date(ticket.createdAt))) && !inside(todayKey())) return 'ended';
  if (ticket.kind === 'change' && plan.kind === 'free') return 'change';
  return plan.hours !== null && used >= plan.hours ? 'hours' : '';
}

// Open tickets with what is due next, the most urgent first. For the lists of what somebody has to do.
async function openTickets(owner, filter) {
  const tickets = await SupportTicket.find({ owner, ...filter, status: { $in: ['new', 'in_progress'] } }).populate('project', 'name clientName projectManagers bd status').lean();
  if (!tickets.length) return [];
  const [plans, office] = await Promise.all([plansFor(tickets.map((t) => t.project?._id)), officeOf(owner)]);
  return tickets.filter((t) => t.project).map((t) => ({ ...t, clock: clockOf(t, targetsOf(plans.find((p) => String(p.project) === String(t.project._id))), office) })).sort((a, b) => a.clock.due - b.clock.due);
}
const linkTo = (ticket, page = '/delivery') => `${page}?tab=support&open=${ticket._id}`;

module.exports = { DELIVERED, OPEN, hoursThisMonth, isDeveloper, linkTo, notCovered, openTickets, planOf, plansFor, supportOnly, ticketFilter };
