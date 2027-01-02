// Leave, expense, attendance and payroll requests move through their steps here, one step at a time.
const ApprovalFlow = require('../models/ApprovalFlow');
const Attendance = require('../models/Attendance');
const AttendanceCorrection = require('../models/AttendanceCorrection');
const Employee = require('../models/Employee');
const Expense = require('../models/Expense');
const ExpenseRequest = require('../models/ExpenseRequest');
const LeaveRequest = require('../models/LeaveRequest');
const PayAdjustment = require('../models/PayAdjustment');
const PayrollRequest = require('../models/PayrollRequest');
const User = require('../models/User');
const { noteDoubleLater } = require('./accounts/looks');
const { STAGES, DEFAULT_FLOW, KINDS, STAGE_ROLE } = require('./approvalStages');
const { MANAGER_ROLES, hasFullAccess } = require('./roles');
const { daysAtWork } = require('./holidays');
const { shiftFor } = require('./shifts');
const { recordPunches } = require('./punches');
const { applyCorrection, undoCorrection } = require('./corrections');
const { place, readAmount } = require('./accounts/adjustments');
const { requestEvent, waitingEvent } = require('./recordEvents');
const { tellEmployees } = require('./notify');
const { approvedToBuy } = require('./operations/buying');

const MODELS = { leave: LeaveRequest, expense: ExpenseRequest, attendance: AttendanceCorrection, payroll: PayrollRequest };
const same = (a, b) => !!a && !!b && String(a._id || a) === String(b._id || b);
const fail = (status, message) => Object.assign(new Error(message), { status });

async function flowFor(owner) {
  const flow = await ApprovalFlow.findOne({ owner }).lean();
  return Object.fromEntries(KINDS.map((kind) => [kind, flow?.[kind]?.length ? flow[kind] : DEFAULT_FLOW[kind]]));
}

// The steps for a new request. A step nobody else could answer is left out: the manager step
// without a manager, and the HR or Accounts step for a request from HR or Accounts itself.
// When that leaves nothing, HR answers for attendance and the Operations Manager for the rest.
function stepsFor(kind, stages, { employee, requester }) {
  const kept = STAGES.filter((stage) => {
    if (!stages.includes(stage)) return false;
    if (stage === 'manager') return !!employee?.manager && !same(employee.manager, requester);
    return stage === 'operations' || requester?.role !== STAGE_ROLE[stage];
  });
  const last = kind === 'attendance' && requester?.role !== STAGE_ROLE.hr ? 'hr' : 'operations';
  return (kept.length ? kept : [last]).map((stage) => ({ stage, status: 'pending' }));
}

async function startApproval(kind, owner, people) {
  const steps = stepsFor(kind, (await flowFor(owner))[kind], people);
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

const answering = (owner) => User.find({ companyOwner: owner, role: { $in: MANAGER_ROLES }, status: 'active' }).select('role employee').lean();

// Approved leave and attendance corrections can still be taken back by the people who give the last word on it.
const canWithdraw = (user, kind, doc) =>
  ['leave', 'attendance'].includes(kind) && doc.status === 'approved' && (hasFullAccess(user) || user.role === 'hr') && (user.role === 'superadmin' || !isOwnRequest(user, doc));

async function leaveDays(leave) {
  // Counted again, because the shift may have changed since the request was made.
  const employee = await Employee.findOne({ _id: leave.employee, owner: leave.owner }).select('owner shift').lean();
  if (!employee) throw fail(409, 'This employee record no longer exists.');
  const days = await daysAtWork(leave.owner, await shiftFor(employee), leave.startDate, leave.endDate);
  if (!days.length) throw fail(409, "None of these dates are working days for this employee.");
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
    link: request.receiptLink,
    note: `Approved request from ${request.requesterName || 'staff'}${request.note ? `. ${request.note}` : ''}`.slice(0, 300),
  });

// What Accounts found about a salary: add money, take it back, or nothing to change on the next salary.
function readOutcome(answer, saved, currency) {
  if (!answer?.side) {
    if (saved?.side) return saved;
    throw fail(400, 'Say what has to change on the salary first.');
  }
  if (!['add', 'take', 'none'].includes(answer.side)) throw fail(400, 'Choose what has to change.');
  return { side: answer.side, amount: answer.side === 'none' ? 0 : readAmount(answer.amount), currency: saved?.currency || currency };
}

const DAY = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const MONTH = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// The employee always hears how their correction ended. Leave and expenses keep going through the automations.
function tellResult(kind, doc, decision, comment) {
  const title = { attendance: () => `Your attendance correction for ${DAY(doc.date)}`, payroll: () => `Your question about your ${MONTH(doc.month)} salary` }[kind];
  if (title) tellEmployees(doc.owner, doc.employee, { title: `${title()} ${decision === 'approved' ? (kind === 'payroll' ? 'has an answer' : 'is approved') : decision === 'withdrawn' ? 'was taken back' : 'was not approved'}`, message: comment, link: '/portal?tab=requests' });
}

// Approves or rejects the current step. `answer` is what Accounts found about a salary. Returns the request as it is afterwards.
async function decide({ kind, id, owner, user, decision, comment = '', answer }) {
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
      if (doc.pay?.state === 'added') throw fail(409, 'Accounts has already added money for this day to a salary, so it cannot be taken back.');
      if (kind === 'attendance') await undoCorrection(doc);
      const updated = await Model.findOneAndUpdate({ _id: id, status: 'approved' }, { $set: { status: 'rejected', stage: null, ...review } }, { new: true });
      if (!updated) throw fail(409, 'Someone else has just changed this request. Refresh and look again.');
      if (kind === 'leave') await unmarkLeave(updated);
      tellResult(kind, updated, 'withdrawn', review.reviewComment);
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
  if (kind === 'payroll' && decision === 'approved') changes.outcome = readOutcome(answer, doc.outcome, doc.outcome?.currency);
  if (changes.status !== 'pending' && ['leave', 'attendance'].includes(kind)) Object.assign(changes, review);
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
  try {
    if (expense) await expense.save();
    if (expense) noteDoubleLater(expense, user);
    if (updated.status === 'approved' && kind === 'attendance') await applyCorrection(updated, user);
    if (updated.status === 'approved' && kind === 'payroll' && updated.outcome.side !== 'none') {
      const { side, amount, currency } = updated.outcome;
      const adjustment = await PayAdjustment.create({ owner, employee: doc.employee, month: doc.month, side, amount, currency, from: 'payroll', createdBy: user._id });
      await Model.updateOne({ _id: id }, { $set: { adjustment: adjustment._id } });
      // It is safe already, so a problem here only means it waits for the next salary.
      await place(adjustment, user).catch((e) => console.error('Salary correction:', e));
    }
  } catch (err) {
    await Model.updateOne({ _id: id }, { $set: { status: 'pending', stage: doc.stage, steps: doc.steps, ...(kind === 'expense' && { expense: null }) } });
    throw err;
  }
  if (updated.status === 'pending') waitingEvent(kind, updated, about);
  else {
    requestEvent(kind, updated.status, updated, about);
    if (kind === 'expense' && updated.status === 'approved') approvedToBuy(updated);
    tellResult(kind, updated, updated.status, comment.trim());
  }
  return updated;
}

module.exports = { answering, leaveDays, markLeave, MODELS, flowFor, startApproval, adoptOldLeave, canDecide, canWithdraw, isWaitingFor, decide, same };
