// The numbers a manager would otherwise look up and type into a weekly report. Counts only, never amounts.
const BdLead = require('../../models/Lead');
const Employee = require('../../models/Employee');
const AttendanceCorrection = require('../../models/AttendanceCorrection');
const Expense = require('../../models/Expense');
const Invoice = require('../../models/Invoice');
const JobOpening = require('../../models/JobOpening');
const Journey = require('../../models/Journey');
const LeaveRequest = require('../../models/LeaveRequest');
const Payment = require('../../models/Payment');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const Proposal = require('../../models/Proposal');
const { measureTouches, touchesIn } = require('../bd/outreach');
const { withPayments } = require('../accounts/invoices');
const { addDays, todayKey } = require('../calendar');
const { stagesOf } = require('../bd/stages');
const { companyMembers, projectFilter } = require('../projects/access');

const row = (label, value, late = false) => ({ label, value, late: late && value > 0 });

async function projectFigures(req, { today, from }) {
  const projects = await Project.find({ ...(await projectFilter(req)), status: 'active' }).select('deadline healthStatus deliveryStage').lean();
  const running = projects.filter((p) => !['delivered', 'support'].includes(p.deliveryStage));
  const ids = projects.map((p) => p._id);
  const [plans, late, review, done] = await Promise.all([
    ProjectPlan.find({ project: { $in: ids } }).select('milestones').lean(),
    ProjectTask.countDocuments({ project: { $in: ids }, status: { $in: ['todo', 'in_progress'] }, due: { $ne: null, $lt: today } }),
    ProjectTask.countDocuments({ project: { $in: ids }, status: 'review' }),
    ProjectTask.countDocuments({ project: { $in: ids }, status: 'done', doneAt: { $gte: new Date(`${from}T00:00:00Z`) } }),
  ]);
  return [
    row('Projects running', running.length),
    row('Projects past their deadline', running.filter((p) => p.deadline && p.deadline.toISOString().slice(0, 10) < today).length, true),
    row('Projects blocked', running.filter((p) => p.healthStatus === 'blocked').length, true),
    row('Milestones reached in 7 days', plans.flatMap((p) => p.milestones).filter((m) => m.doneOn >= from).length),
    row('Tasks finished in 7 days', done),
    row('Tasks overdue', late, true),
    row('Tasks waiting for a check', review),
  ];
}

async function bdFigures(req, { owner, today, from }) {
  const projects = await Project.find({ user: { $in: await companyMembers(owner) }, status: { $ne: 'cancelled' } }).distinct('_id');
  const [sent, answered, won, waiting, follow, stages, touches] = await Promise.all([
    Proposal.countDocuments({ owner, sentOn: { $gte: from } }),
    BdLead.countDocuments({ owner, repliedOn: { $gte: from } }),
    BdLead.countDocuments({ owner, status: 'won', closedOn: { $gte: from } }),
    BdLead.countDocuments({ owner, status: 'won', project: null }),
    BdLead.countDocuments({ owner, status: { $in: BdLead.OPEN }, followUpOn: { $ne: null, $lt: today } }),
    stagesOf(owner, projects),
    touchesIn(owner, from, today),
  ]);
  return [
    row('Proposals sent in 7 days', sent),
    row('People contacted by outreach in 7 days', measureTouches(touches).reached),
    row('Clients who answered in 7 days', answered),
    row('Clients won in 7 days', won),
    row('Won, not handed over yet', waiting, true),
    row('Follow-ups overdue', follow, true),
    row('Payments to ask for', stages.filter((s) => s.state === 'ready').length),
    row('Clients late with a payment', stages.filter((s) => s.state === 'requested' && s.late).length, true),
  ];
}

async function hrFigures(req, { owner, today, from }) {
  const count = (kind) => Journey.countDocuments({ owner, kind, status: 'active' });
  const [people, joined, joining, leaving, steps, positions, leave, corrections, away] = await Promise.all([
    Employee.countDocuments({ owner, status: 'active' }),
    Employee.countDocuments({ owner, status: 'active', dateOfJoining: { $gte: new Date(from), $lte: new Date(`${today}T23:59:59Z`) } }),
    count('onboarding'), count('offboarding'),
    Journey.find({ owner, status: 'active' }).select('steps').lean(),
    JobOpening.countDocuments({ owner, status: 'open' }),
    LeaveRequest.countDocuments({ owner, status: 'pending' }),
    AttendanceCorrection.countDocuments({ owner, status: 'pending' }),
    LeaveRequest.distinct('employee', { owner, status: 'approved', startDate: { $lte: today }, endDate: { $gte: today } }),
  ]);
  return [
    row('Active employees', people), row('Joined in 7 days', joined), row('Joining', joining), row('Leaving', leaving),
    row('Joining and leaving steps overdue', steps.flatMap((j) => j.steps).filter((s) => !s.doneAt && s.due < today).length, true),
    row('Open positions', positions), row('On leave today', away.length), row('Leave requests without an answer', leave), row('Attendance corrections without an answer', corrections),
  ];
}

async function accountsFigures(req, { owner, today }) {
  const [sent, drafts, bills, late, confirm] = await Promise.all([
    Invoice.find({ owner, status: 'sent' }).lean().then((rows) => withPayments(owner, rows)),
    Invoice.countDocuments({ owner, status: 'draft' }),
    Expense.countDocuments({ owner, status: 'pending', category: { $ne: 'salary' }, dueDate: { $ne: null, $gte: today, $lte: addDays(today, 7) } }),
    Expense.countDocuments({ owner, status: 'pending', category: { $ne: 'salary' }, dueDate: { $nin: [null, ''], $lt: today } }),
    companyMembers(owner).then((members) => Payment.countDocuments({ user: { $in: members }, status: 'pending' })),
  ]);
  const unpaid = sent.filter((i) => i.left > 0);
  return [
    row('Invoices not paid yet', unpaid.length), row('Invoices late', unpaid.filter((i) => i.dueDate && i.dueDate < today).length, true), row('Invoices to send', drafts),
    row('Client payments to confirm', confirm), row('Bills due in 7 days', bills), row('Bills late', late, true),
  ];
}

const BY_ROLE = { project_manager: projectFigures, bd_manager: bdFigures, hr: hrFigures, accountant: accountsFigures, admin: projectFigures, operations_manager: projectFigures };
const figuresFor = async (req) => {
  const today = todayKey();
  return BY_ROLE[req.user.role]?.(req, { owner: req.companyOwnerId, today, from: addDays(today, -6) }) || [];
};

module.exports = { figuresFor };
