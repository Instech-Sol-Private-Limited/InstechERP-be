// What still has to be settled before the salaries of a month are right, and with whom it is. Never an amount.
const AttendanceCorrection = require('../../models/AttendanceCorrection');
const Employee = require('../../models/Employee');
const LeaveRequest = require('../../models/LeaveRequest');
const PayrollRequest = require('../../models/PayrollRequest');
const Notification = require('../../models/Notification');
const User = require('../../models/User');
const { STAGE_ROLE } = require('../approvalStages');
const { todayKey } = require('../calendar');
const { tellDesk, tellUsers } = require('../notify');
const { fail } = require('../hr/access');
const { lastDayOf } = require('./pay');

const HOLDERS = { manager: 'their manager', hr: 'HR', accounts: 'Accounts', operations: 'the Operations Manager' };

async function openPoints(owner, month) {
  const [start, end] = [`${month}-01`, lastDayOf(month)];
  const pending = { owner, status: 'pending' };
  const [leave, corrections, questions, people] = await Promise.all([
    LeaveRequest.find({ ...pending, startDate: { $lte: end }, endDate: { $gte: start } }).select('employee stage').lean(),
    AttendanceCorrection.find({ ...pending, date: { $gte: start, $lte: end } }).select('employee stage').lean(),
    PayrollRequest.find({ ...pending, month: { $lte: month } }).select('employee stage').lean(),
    Employee.find({ owner, status: 'active' }).select('employeeName manager basicSalary bankAccountNumber dateOfJoining').sort('employeeName').lean(),
  ]);
  const byId = new Map(people.map((p) => [String(p._id), p]));
  const asked = (key, label, rows, href) => ({ key, label, href, kind: 'request', rows: rows.filter((r) => byId.has(String(r.employee))).map((r) => ({ name: byId.get(String(r.employee)).employeeName, holder: HOLDERS[r.stage] || 'HR', stage: r.stage, manager: byId.get(String(r.employee)).manager })) });
  const paid = people.filter((p) => !p.dateOfJoining || p.dateOfJoining.toISOString().slice(0, 10) <= end);
  const missing = (key, label, field) => ({ key, label, href: '/hr?tab=employees', kind: 'record', rows: paid.filter((p) => !p[field]).map((p) => ({ name: p.employeeName, holder: 'HR', stage: 'hr' })) });
  return [
    asked('leave', 'Leave without an answer', leave, '/dashboard/approvals'),
    asked('corrections', 'Attendance corrections without an answer', corrections, '/dashboard/approvals'),
    asked('questions', 'Salary questions without an answer', questions, '/dashboard/approvals'),
    missing('salary', 'No salary on their record', 'basicSalary'),
    missing('bank', 'No bank account on their record', 'bankAccountNumber'),
  ].filter((p) => p.rows.length);
}

const forReader = (points) => points.map((p) => ({ ...p, rows: p.rows.map(({ name, holder }) => ({ name, holder })) }));

// One message for everybody who holds something up, at most once a day.
async function remind(owner, month, user) {
  const points = await openPoints(owner, month);
  if (!points.length) throw fail(409, 'Nothing is open any more.');
  const name = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const title = `Needed for the salaries of ${name}`;
  const lists = new Map();
  const add = (who, label) => { const list = lists.get(who) || new Map(); list.set(label, (list.get(label) || 0) + 1); lists.set(who, list); };
  points.forEach((p) => p.rows.forEach((r) => add(r.stage === 'manager' && r.manager ? `user:${r.manager}` : r.stage === 'manager' ? 'hr' : r.stage, p.label)));

  const already = new Set((await Notification.find({ owner, title, createdAt: { $gte: new Date(Date.now() - 86400000) } }).distinct('user')).map(String));
  let told = 0;
  for (const [who, list] of lists) {
    const message = [...list].map(([label, n]) => `${label}: ${n}`).join('. ');
    const role = STAGE_ROLE[who];
    const people = (role ? await User.find({ companyOwner: owner, role, status: 'active' }).distinct('_id') : [who.split(':')[1]]).map(String);
    const link = who.startsWith('user:') ? '/dashboard/approvals' : '/hr?tab=payroll';
    if (role && !people.length) { await tellDesk(owner, 'hr', { title, message, link }); told += 1; continue; }
    const now = people.filter((p) => !already.has(p) && p !== String(user._id));
    await tellUsers(owner, now, { title, message, link });
    told += now.length;
  }
  return { told, day: todayKey() };
}

module.exports = { forReader, openPoints, remind };
