// Where HR, Accounts and Operations ask employees for something, and answer what employees ask them.
const express = require('express');
const DeskRequest = require('../models/DeskRequest');
const Employee = require('../models/Employee');
const { protect } = require('../middleware/auth');
const { runsAccounts } = require('../utils/accounts/access');
const { isDateKey, todayKey } = require('../utils/calendar');
const { DESK_NAME, OPEN, deskEvent, moveOn, readMessage, tellEmployees } = require('../utils/desk');
const { categoryOf } = require('../utils/documents/files');
const { fail, route, runsHr, same } = require('../utils/hr/access');
const { runsOperations } = require('../utils/operations/access');

const router = express.Router();
router.use(protect);

const RUNS = { hr: runsHr, accounts: runsAccounts, operations: runsOperations };
const PORTAL = '/portal?tab=requests';

// For the numbers in the menu.
router.get('/count', route(async (req) => {
  const count = (filter) => DeskRequest.countDocuments({ owner: req.companyOwnerId, ...filter });
  const [mine, hr, accounts, operations] = await Promise.all([
    req.user.employee ? count({ employee: req.user.employee, status: 'with_employee' }) : 0,
    ...DeskRequest.DESKS.map((desk) => (RUNS[desk](req.user) ? count({ desk, status: 'with_staff', ...(req.user.role !== 'superadmin' && req.user.employee && { employee: { $ne: req.user.employee } }) }) : 0)),
  ]);
  return { mine, hr, accounts, operations };
}));

const desk = express.Router({ mergeParams: true });
router.use('/desk/:desk', (req, _res, next) => (Object.hasOwn(RUNS, req.params.desk) && RUNS[req.params.desk](req.user) ? next() : next(fail(403, 'Only that department can do this.'))), desk);

desk.get('/', route(async (req) => {
  const today = todayKey();
  const filter = { owner: req.companyOwnerId, desk: req.params.desk };
  const load = (extra, sort, limit) => DeskRequest.find({ ...filter, ...extra }).populate('employee', 'employeeName designation').populate('messages.by createdBy', 'name').sort(sort).limit(limit).lean();
  const [open, closed, people] = await Promise.all([
    load({ status: { $in: OPEN } }, '-urgent createdAt', 1000),
    load({ status: { $nin: OPEN } }, '-closedAt', 100),
    Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName department').sort('employeeName').lean(),
  ]);
  const row = (r) => ({ ...r, late: r.status === 'with_employee' && !!r.dueDate && r.dueDate < today, own: req.user.role !== 'superadmin' && same(req.user.employee, r.employee) });
  return { open: open.map(row), closed: closed.map(row), people };
}));

// The same request can go to several people; each of them answers their own.
desk.post('/', route(async (req) => {
  const { topic, title, dueDate = '' } = req.body;
  const wants = topic === 'document' && req.params.desk === 'hr' ? [...new Set([].concat(req.body.wants || []))].filter((key) => categoryOf('employee', key)) : [];
  const ids = [...new Set([].concat(req.body.employees || []).map(String))].filter((id) => /^[a-f\d]{24}$/i.test(id));
  if (!DeskRequest.STAFF_TOPICS.includes(topic)) throw fail(400, 'Choose what kind of request it is.');
  if (dueDate && (!isDateKey(dueDate) || dueDate < todayKey())) throw fail(400, 'Choose a date from today on.');
  const employees = await Employee.find({ _id: { $in: ids }, owner: req.companyOwnerId, status: 'active' }).select('employeeName').lean();
  if (!employees.length) throw fail(400, 'Choose at least one person.');
  const message = readMessage(req.body, false);
  const messages = message.text || message.link ? [{ ...message, by: req.user._id, side: 'staff' }] : [];
  const rows = await DeskRequest.create(employees.map((e) => ({ owner: req.companyOwnerId, desk: req.params.desk, employee: e._id, askedBy: 'staff', topic, title, wants, dueDate, status: 'with_employee', messages, createdBy: req.user._id })));
  rows.forEach((r) => deskEvent('asked', r, req.user, employees.find((e) => same(e, r.employee))));
  await tellEmployees(req.companyOwnerId, employees.map((e) => e._id), { title: `${DESK_NAME[req.params.desk]} needs something from you: ${rows[0].title}`, message: message.text, link: PORTAL });
  return { sent: rows.length };
}, 201));

const find = async (req) => {
  const filter = { _id: req.params.id, owner: req.companyOwnerId, desk: req.params.desk };
  const request = await DeskRequest.findOne(filter).select('employee').lean();
  if (!request) throw fail(404, 'Request not found.');
  if (req.user.role !== 'superadmin' && same(req.user.employee, request.employee)) throw fail(403, 'Somebody else has to handle your own request. Answer it in your portal.');
  return filter;
};

// Sends it back to the employee with a question or a remark.
desk.post('/:id/reply', route(async (req) => {
  const message = readMessage(req.body);
  const request = await moveOn(await find(req), OPEN, { user: req.user, side: 'staff', message, status: 'with_employee' });
  await tellEmployees(req.companyOwnerId, request.employee, { title: `${DESK_NAME[request.desk]} replied: ${request.title}`, message: message.text, link: PORTAL });
  return null;
}));

desk.post('/:id/close', route(async (req) => {
  const status = req.body.status === 'cancelled' ? 'cancelled' : 'done';
  const message = readMessage(req.body, false);
  const request = await moveOn(await find(req), OPEN, { user: req.user, side: 'staff', message, status });
  const employee = await Employee.findById(request.employee).select('employeeName').lean();
  if (status === 'done') deskEvent('done', request, req.user, employee);
  await tellEmployees(req.companyOwnerId, request.employee, { title: `${DESK_NAME[request.desk]} ${status === 'done' ? 'finished' : 'closed'}: ${request.title}`, message: message.text, link: PORTAL });
  return null;
}));

module.exports = router;
