// Leave and expense requests move through their steps here, one step at a time.
const ApprovalFlow = require('../models/ApprovalFlow');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Expense = require('../models/Expense');
const ExpenseRequest = require('../models/ExpenseRequest');
const LeaveRequest = require('../models/LeaveRequest');
const { STAGES, DEFAULT_FLOW, STAGE_ROLE } = require('./approvalStages');
const { MANAGER_ROLES, hasFullAccess } = require('./roles');
const { shiftFor, workingDaysOf } = require('./shifts');
const { recordPunches } = require('./punches');
const { workingDays } = require('./calendar');
const { requestEvent, waitingEvent } = require('./recordEvents');

const MODELS = { leave: LeaveRequest, expense: ExpenseRequest };
const same = (a, b) => !!a && !!b && String(a._id || a) === String(b._id || b);
const fail = (status, message) => Object.assign(new Error(message), { status });

async function flowFor(owner) {
  const flow = await ApprovalFlow.findOne({ owner }).lean();
  return { leave: flow?.leave || DEFAULT_FLOW.leave, expense: flow?.expense || DEFAULT_FLOW.expense };
}

// The steps for a new request. A step nobody else could answer is left out: the manager step
// without a manager, and the HR or Accounts step for a request from HR or Accounts itself.
function stepsFor(stages, { employee, requester }) {
  const kept = STAGES.filter((stage) => {
    if (!stages.includes(stage)) return false;
    if (stage === 'manager') return !!employee?.manager && !same(employee.manager, requester);
    return stage === 'operations' || requester?.role !== STAGE_ROLE[stage];
  });
  return (kept.length ? kept : ['operations']).map((stage) => ({ stage, status: 'pending' }));
}

async function startApproval(kind, owner, people) {
  const steps = stepsFor((await flowFor(owner))[kind], people);
  return { status: 'pending', stage: steps[0].stage, steps };
}

// Leave that was waiting before approvals had steps joins at the first step.
async function adoptOldLeave(owner) {
  const waiting = await LeaveRequest.find({ owner, status: 'pending', stage: null }).select('employee').lean();
  if (!waiting.length) return;
  const employees = await Employee.find({ _id: { $in: waiting.map((l) => l.employee) } }).select('manager').lean();
  for (const leave of waiting) {
    const start = await startApproval('leave', owner, { employee: employees.find((e) => same(e, leave.employee)) });
    await LeaveRequest.updateOne({ _id: leave._id, status: 'pending', stage: null }, { $set: start });
  }
}

const isOwnRequest = (user, doc) => same(doc.requestedBy, user) || same(user.employee, doc.employee);

function holdsStage(user, stage, employee) {
  if (stage === 'manager') return MANAGER_ROLES.includes(user.role) && same(employee?.manager, user);
  return user.role === STAGE_ROLE[stage];
}

// `employee` is the employee record of the person who asked, with its manager.
function canDecide(user, doc, employee) {
  if (doc.status !== 'pending') return false;
  if (user.role === 'superadmin') return true;
  if (!doc.stage || isOwnRequest(user, doc)) return false;
  return hasFullAccess(user) || holdsStage(user, doc.stage, employee);
}

// Whether the request is really waiting for this user. The Super Admin and the Operations Manager can
// answer any request, but one that sits with somebody else only reaches them when nobody else can answer.
// `staff` are the company's active staff logins.
function isWaitingFor(user, doc, employee, staff) {
  if (!canDecide(user, doc, employee)) return false;
  if (!isOwnRequest(user, doc) && holdsStage(user, doc.stage, employee)) return true;
  return hasFullAccess(user) && !staff.some((s) => !isOwnRequest(s, doc) && holdsStage(s, doc.stage, employee));
}

// Approved leave can still be taken back by the people who give the last word on it.
const canWithdraw = (user, kind, doc) =>
  kind === 'leave' && doc.status === 'approved' && (hasFullAccess(user) || user.role === 'hr') && (user.role === 'superadmin' || !isOwnRequest(user, doc));

async function leaveDays(leave) {
  // Counted again, because the shift may have changed since the request was made.
  const employee = await Employee.findOne({ _id: leave.employee, owner: leave.owner }).select('owner shift').lean();
  if (!employee) throw fail(409, 'This employee record no longer exists.');
  const days = workingDays(leave.startDate, leave.endDate, workingDaysOf(await shiftFor(employee)));
  if (!days.length) throw fail(409, "None of these dates are working days on the employee's current shift.");
  return days;
}

// Show approved leave in attendance, without touching days that are already recorded.
async function markLeave(leave, days, user) {
  const recorded = new Set((await Attendance.find({ employee: leave.employee, date: { $in: days } }).select('date').lean()).map((a) => a.date));
  const rows = days.filter((date) => !recorded.has(date)).map((date) => ({ owner: leave.owner, employee: leave.employee, date, status: 'leave', leaveRequest: leave._id, markedBy: user._id }));
  if (rows.length) await Attendance.insertMany(rows);
}

async function unmarkLeave(leave) {
  await Attendance.deleteMany({ leaveRequest: leave._id, status: 'leave' });
  const employee = await Employee.findOne({ _id: leave.employee, owner: leave.owner }).lean();
  if (employee) await recordPunches(employee); // they may have come in on those days
}

const expenseFrom = (request) =>
  new Expense({
    owner: request.owner,
    createdBy: request.requestedBy,
    title: request.title,
    category: request.category,
    amount: request.amount,
    currency: request.currency,
    date: new Date(`${request.date}T00:00:00.000Z`),
    vendor: request.vendor,
    status: 'pending', // Accounts marks it as paid
    note: `Approved request from ${request.requesterName || 'staff'}${request.note ? `. ${request.note}` : ''}`.slice(0, 300),
  });

// Approves or rejects the current step. Returns the request as it is afterwards.
async function decide({ kind, id, owner, user, decision, comment = '' }) {
  if (!['approved', 'rejected'].includes(decision)) throw fail(400, 'Status must be approved or rejected.');
  if (typeof comment !== 'string' || comment.length > 500) throw fail(400, 'The comment cannot be longer than 500 characters.');
  const Model = MODELS[kind];
  if (!Model) throw fail(404, 'Request not found.');
  if (kind === 'leave') await adoptOldLeave(owner);
  const doc = await Model.findOne({ _id: id, owner }).lean();
  if (!doc) throw fail(404, 'Request not found.');
  const employee = doc.employee && (await Employee.findOne({ _id: doc.employee, owner }).select('employeeName manager').lean());
  const about = { owner, actor: user._id, employee };

  const now = new Date();
  const mark = { status: decision, by: user._id, at: now, comment: comment.trim() };
  const review = { reviewedBy: user._id, reviewedAt: now, reviewComment: comment.trim() };

  if (doc.status !== 'pending') {
    if (decision === 'rejected' && canWithdraw(user, kind, doc)) {
      const updated = await Model.findOneAndUpdate({ _id: id, status: 'approved' }, { $set: { status: 'rejected', stage: null, ...review } }, { new: true });
      if (!updated) throw fail(409, 'Someone else has just changed this request. Refresh and look again.');
      await unmarkLeave(updated);
      requestEvent(kind, 'rejected', updated, about);
      return updated;
    }
    // Someone without a say in it should not learn more than that.
    throw fail(409, doc.status === 'cancelled' ? 'This request was cancelled.' : `This request is already ${doc.status}.`);
  }
  if (!canDecide(user, doc, employee)) throw fail(403, isOwnRequest(user, doc) ? 'You cannot answer your own request.' : 'This request is not waiting for you.');

  const steps = doc.steps.map((s) => ({ ...s }));
  let at = steps.findIndex((s) => s.status === 'pending');
  steps[at] = { ...steps[at], ...mark };
  if (decision === 'approved') {
    // A yes from the Super Admin or the Operations Manager is final. Anyone else also answers the steps right after this one that are theirs too.
    for (at += 1; at < steps.length && (hasFullAccess(user) || holdsStage(user, steps[at].stage, employee)); at += 1) steps[at] = { ...steps[at], ...mark };
  }
  const next = decision === 'approved' ? steps.find((s) => s.status === 'pending') : null;
  const changes = { steps, stage: next?.stage || null, status: next ? 'pending' : decision };

  let days;
  let expense;
  if (changes.status !== 'pending' && kind === 'leave') Object.assign(changes, review);
  if (changes.status === 'approved' && kind === 'leave') {
    days = await leaveDays(doc);
    changes.days = days.length;
  }
  if (changes.status === 'approved' && kind === 'expense') {
    expense = expenseFrom(doc);
    changes.expense = expense._id;
  }

  // Only if it is still at the step we looked at, so two answers at once cannot both count.
  const updated = await Model.findOneAndUpdate({ _id: id, status: 'pending', stage: doc.stage }, { $set: changes }, { new: true, runValidators: true });
  if (!updated) throw fail(409, 'Someone else has just answered this request. Refresh and look again.');
  if (days) await markLeave(updated, days, user);
  if (expense) {
    try {
      await expense.save();
    } catch (err) {
      await Model.updateOne({ _id: id }, { $set: { status: 'pending', stage: doc.stage, steps: doc.steps, expense: null } });
      throw err;
    }
  }
  if (updated.status === 'pending') waitingEvent(kind, updated, about);
  else requestEvent(kind, updated.status, updated, about);
  return updated;
}

module.exports = { MODELS, flowFor, startApproval, adoptOldLeave, canDecide, canWithdraw, isWaitingFor, decide, same };
