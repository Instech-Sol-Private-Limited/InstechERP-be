// The employee's own requests in one place, and their own payslips. Mounted by portal.js, which checks
// that the login belongs to an active employee.
const express = require('express');
const AttendanceCorrection = require('../models/AttendanceCorrection');
const DeskRequest = require('../models/DeskRequest');
const Employee = require('../models/Employee');
const ExpenseRequest = require('../models/ExpenseRequest');
const LeaveRequest = require('../models/LeaveRequest');
const OfficeDocument = require('../models/OfficeDocument');
const PayAdjustment = require('../models/PayAdjustment');
const Payroll = require('../models/Payroll');
const PayrollRequest = require('../models/PayrollRequest');
const PayrollRun = require('../models/PayrollRun');
const { startApproval } = require('../utils/approvals');
const { loansOf } = require('../utils/accounts/loans');
const { settingsFor } = require('../utils/accounts/settings');
const { isMonthKey, todayKey } = require('../utils/calendar');
const { readCorrection, rulesFor, usedIn } = require('../utils/corrections');
const { DESK_PAGE, deskEvent, moveOn, readMessage, tellDesk } = require('../utils/desk');
const { fail, route } = require('../utils/hr/access');
const { readLink } = require('../utils/links');
const { requestEvent, waitingEvent } = require('../utils/recordEvents');

const router = express.Router();
// Files they uploaded just before (routes/myDocuments.js), as part of a message.
async function readFiles(req) {
  const ids = [].concat(req.body.files || []).map(String).filter((id) => /^[a-f\d]{24}$/i.test(id)).slice(0, 20);
  if (!ids.length) return [];
  return (await OfficeDocument.find({ _id: { $in: ids }, owner: req.companyOwnerId, record: req.user.employee, fromEmployee: true }).select('name').lean()).map((d) => ({ document: d._id, name: d.name }));
}
const mine = (req) => ({ owner: req.companyOwnerId, employee: req.user.employee });

const PAY_FIELDS = 'employee employeeName role department month currency workingDays presentDays paidLeaves unpaidLeaves absentDays lateDays baseSalary allowance bonus overtime arrears deductions advance loanDeduction tax eobi recovery eobiEmployer grossSalary netSalary status paidDate';

// Only salaries that were approved or paid. A sheet that is still being prepared can change.
async function payslips(req) {
  const signedOff = await PayrollRun.find({ owner: req.companyOwnerId, status: { $in: ['approved', 'paid'] } }).distinct('payrolls');
  return Payroll.find({ ...mine(req), $or: [{ status: 'paid' }, { _id: { $in: signedOff }, status: 'pending' }] }).select(PAY_FIELDS).populate('employee', 'bankName bankAccountNumber').sort('-month').lean();
}

router.get('/payslips', route(async (req) => {
  const [rows, { company }, loans] = await Promise.all([payslips(req), settingsFor(req.companyOwnerId), loansOf(req.companyOwnerId, { employees: [req.user.employee] })]);
  const [corrections, coming] = await Promise.all([
    PayAdjustment.find({ ...mine(req), payroll: { $in: rows.map((r) => r._id) } }).select('payroll month side amount currency').lean(),
    PayAdjustment.find({ ...mine(req), settlement: null, payroll: { $nin: rows.map((r) => r._id) } }).select('month side amount currency').sort('createdAt').lean(),
  ]);
  const owed = loans.filter((l) => l.left > 0).map(({ _id, kind, amount, repaid, left, instalment, givenOn, startMonth }) => ({ _id, kind, amount, repaid, left, instalment, givenOn, startMonth }));
  return { company, loans: owed, payslips: rows.map((r) => ({ ...r, corrections: corrections.filter((c) => String(c.payroll) === String(r._id)) })), coming };
}));

router.get('/requests', route(async (req) => {
  const own = mine(req);
  const month = todayKey().slice(0, 7);
  const recent = (query) => query.sort('-createdAt').limit(100).lean();
  const [leave, expense, attendance, payroll, desk, rules, used] = await Promise.all([
    recent(LeaveRequest.find(own).populate('steps.by', 'name')),
    recent(ExpenseRequest.find({ owner: own.owner, requestedBy: req.user._id }).populate('steps.by', 'name').populate('expense', 'status')),
    recent(AttendanceCorrection.find(own).select('-pay -checkedBy -checkedAt').populate('steps.by reviewedBy', 'name')),
    recent(PayrollRequest.find(own).populate('steps.by', 'name').populate('adjustment', 'payroll settlement')),
    recent(DeskRequest.find(own).populate('messages.by', 'name')),
    rulesFor(req.companyOwnerId),
    usedIn(req.user.employee, month),
  ]);
  const paidIn = new Map((await payslips(req)).map((p) => [String(p._id), p.month]));
  const items = [
    ...leave.map((r) => ({ ...r, kind: 'leave' })),
    ...expense.map((r) => ({ ...r, kind: 'expense' })),
    ...attendance.map((r) => ({ ...r, kind: 'attendance' })),
    // What Accounts found is theirs to know once it is final.
    ...payroll.map(({ adjustment, outcome, ...r }) => ({ ...r, kind: 'payroll', outcome: r.status === 'approved' ? outcome : null, paidIn: paidIn.get(String(adjustment?.payroll)) || null })),
    ...desk.map((r) => ({ ...r, kind: 'desk' })),
  ];
  return { rules: { ...rules, used }, items: items.sort((a, b) => b.createdAt - a.createdAt) };
}));

const me = (req) => Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId }).select('employeeName manager owner shift dateOfJoining').lean();
// Two clicks at once end at the unique index.
const once = async (work, message) => {
  try {
    return await work();
  } catch (err) {
    throw err.code === 11000 ? fail(409, message) : err;
  }
};
const announce = (kind, request, req, employee) => {
  const about = { owner: req.companyOwnerId, actor: req.user._id, employee };
  requestEvent(kind, 'requested', request, about);
  waitingEvent(kind, request, about);
  return { _id: request._id };
};

router.post('/requests/attendance', route(async (req) => {
  const employee = await me(req);
  const data = await readCorrection(employee, req.body);
  const steps = await startApproval('attendance', req.companyOwnerId, { employee, requester: req.user });
  const request = await once(() => AttendanceCorrection.create({ ...mine(req), ...data, ...steps }), 'You already asked for a correction of this day.');
  return announce('attendance', request, req, employee);
}, 201));

router.post('/requests/payroll', route(async (req) => {
  const employee = await me(req);
  const { month, topic, details } = req.body;
  if (!isMonthKey(month) || month > todayKey().slice(0, 7)) throw fail(400, 'Choose the month of the salary.');
  const salary = (await payslips(req)).find((p) => p.month === month);
  const steps = await startApproval('payroll', req.companyOwnerId, { employee, requester: req.user });
  const request = await once(
    () => PayrollRequest.create({ ...mine(req), payroll: salary?._id || null, month, topic, details, link: readLink(req.body.link), outcome: { currency: salary?.currency || 'PKR' }, ...steps }),
    'You already have an open question about this salary.'
  );
  return announce('payroll', request, req, employee);
}, 201));

router.post('/requests/desk', route(async (req) => {
  const { desk, topic, title } = req.body;
  if (!DeskRequest.DESKS.includes(desk)) throw fail(400, 'Choose who you want to ask.');
  if (!DeskRequest.EMPLOYEE_TOPICS[desk].includes(topic)) throw fail(400, 'Choose what it is about.');
  const message = readMessage(req.body, false, await readFiles(req));
  const request = await DeskRequest.create({ ...mine(req), desk, topic, title, urgent: desk === 'operations' && req.body.urgent === true, askedBy: 'employee', status: 'with_staff', createdBy: req.user._id, messages: message.text || message.link || message.files.length ? [{ ...message, by: req.user._id, side: 'employee' }] : [] });
  const employee = await me(req);
  deskEvent('received', request, req.user, employee);
  await tellDesk(req.companyOwnerId, desk, { title: `${request.urgent ? 'Urgent: ' : ''}${employee.employeeName} asks: ${request.title}`, link: DESK_PAGE[desk] });
  return { _id: request._id };
}, 201));

router.post('/requests/desk/:id/reply', route(async (req) => {
  // They can also add something while it is with the department.
  const request = await moveOn({ _id: req.params.id, ...mine(req) }, ['with_employee', 'with_staff'], { user: req.user, side: 'employee', message: readMessage(req.body, true, await readFiles(req)), status: 'with_staff' });
  const employee = await me(req);
  deskEvent('answered', request, req.user, employee);
  await tellDesk(req.companyOwnerId, request.desk, { title: `${employee.employeeName} answered: ${request.title}`, link: DESK_PAGE[request.desk] });
  return null;
}));

const CANCEL = { attendance: AttendanceCorrection, payroll: PayrollRequest };
router.post('/requests/:kind/:id/cancel', route(async (req) => {
  const own = { _id: req.params.id, ...mine(req) };
  if (req.params.kind === 'desk') {
    await moveOn({ ...own, askedBy: 'employee' }, ['with_employee', 'with_staff'], { user: req.user, side: 'employee', status: 'cancelled' });
    return null;
  }
  const Model = Object.hasOwn(CANCEL, req.params.kind) && CANCEL[req.params.kind];
  if (!Model || !(await Model.exists(own))) throw fail(404, 'Request not found.');
  if (!(await Model.findOneAndUpdate({ ...own, status: 'pending' }, { $set: { status: 'cancelled', stage: null } }))) throw fail(409, 'This request already has an answer.');
  return null;
}));

module.exports = router;
