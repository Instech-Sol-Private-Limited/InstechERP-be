// What requests between employees, their managers, HR and Accounts offer to automations. Never an amount.
const AttendanceCorrection = require('../../models/AttendanceCorrection');
const DeskRequest = require('../../models/DeskRequest');
const User = require('../../models/User');
const { DESK_PAGE } = require('../../utils/desk');
const { STAGE_ROLE } = require('../../utils/approvalStages');
const { REASONS } = AttendanceCorrection;

const sentence = (value) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
const choice = (key, label, values, names = {}) => ({ key, label, type: 'choice', options: values.map((value) => ({ value, label: names[value] || sentence(value) })) });
const date = (key, label) => ({ key, label, type: 'date' });

const PORTAL = '/portal?tab=requests';
const ATTENDANCE = { group: 'Attendance corrections', recordLabel: null, link: '/dashboard/approvals', portalLink: PORTAL, fields: [date('date', 'The day'), choice('reason', 'Reason', REASONS)] };
const PAYROLL = { group: 'Salary questions', about: 'none', recordLabel: 'Who asked', link: '/dashboard/approvals', roleLinks: { project_manager: '', bd_manager: '', admin: '' }, portalLink: PORTAL, fields: [{ key: 'month', label: 'Month (YYYY-MM)', type: 'text' }] };
const DESK = {
  group: 'Requests to and from employees', recordLabel: 'Request', portalLink: PORTAL, link: '',
  roleLinks: { project_manager: '', bd_manager: '' },
  fields: [choice('desk', 'Department', DeskRequest.DESKS, { hr: 'HR' }), date('dueDate', 'Needed by')],
};

const dayRange = (day) => ({ $gte: new Date(`${day}T00:00:00Z`), $lt: new Date(Date.parse(`${day}T00:00:00Z`) + 86400000) });
const APPROVERS = [{ key: 'approvers', label: 'Whoever has to answer it' }];

module.exports = {
  triggers: [
    { ...ATTENDANCE, key: 'requests.attendance.requested', label: 'An attendance correction is requested' },
    { ...ATTENDANCE, key: 'requests.attendance.approved', label: 'An attendance correction is approved' },
    { ...ATTENDANCE, key: 'requests.attendance.rejected', label: 'An attendance correction is rejected or taken back' },
    {
      ...ATTENDANCE, key: 'requests.attendance.open', kind: 'date', label: 'An attendance correction still has no answer', people: APPROVERS,
      async find({ owner, day }) {
        const rows = await AttendanceCorrection.find({ owner, status: 'pending', createdAt: dayRange(day) }).populate('employee', 'employeeName manager').lean();
        return Promise.all(rows.filter((c) => c.employee).map(async (c) => ({
          employee: c.employee._id, record: { kind: 'attendance', id: c._id, label: c.employee.employeeName }, data: c,
          people: { approvers: c.stage === 'manager' ? c.employee.manager : await User.find({ companyOwner: owner, role: STAGE_ROLE[c.stage], status: 'active' }).distinct('_id') },
        })));
      },
    },
    { ...PAYROLL, key: 'requests.payroll.requested', label: 'Someone asks about their salary' },
    { ...PAYROLL, key: 'requests.payroll.approved', label: 'A salary question is answered' },
    { ...PAYROLL, key: 'requests.payroll.rejected', label: 'A salary question is turned down' },
    { ...DESK, key: 'requests.desk.asked', label: 'HR, Accounts or Operations asks someone for something' },
    { ...DESK, key: 'requests.desk.answered', label: 'The employee answers' },
    { ...DESK, key: 'requests.desk.received', label: 'An employee asks HR, Accounts or Operations for something' },
    { ...DESK, key: 'requests.desk.done', label: 'A request is finished' },
    {
      ...DESK, key: 'requests.desk.due', kind: 'date', label: 'Something is needed from an employee by this day',
      find: async ({ owner, day }) => (await DeskRequest.find({ owner, status: 'with_employee', dueDate: day }).lean()).map((r) => ({ employee: r.employee, record: { kind: 'desk', id: r._id, label: r.title, link: DESK_PAGE[r.desk] }, data: r })),
    },
  ],
  templates: [
    {
      key: 'requests-attendance', group: 'Attendance corrections', name: 'Correction without an answer', description: 'Reminds whoever has to answer after two days, and tells HR.',
      trigger: { key: 'requests.attendance.open', config: { when: 'after', days: 2, time: '10:00' } },
      steps: [
        { action: 'notify', config: { to: ['person:approvers'], title: '{{employee.name}} still waits for your answer', message: 'Attendance correction for {{date}}.' } },
        { action: 'notify', config: { to: ['role:hr'], title: 'Attendance correction of {{employee.name}} has no answer yet', message: 'It is about {{date}}, and was asked for two days ago.' } },
      ],
    },
    {
      key: 'requests-due', group: 'Requests to and from employees', name: 'Needed tomorrow', description: 'Reminds the employee the day before a department needs something.',
      trigger: { key: 'requests.desk.due', config: { when: 'before', days: 1, time: '10:00' } },
      steps: [{ action: 'notify', config: { to: ['employee'], title: 'Needed by tomorrow: {{record}}', message: 'Answer it under Requests in your portal.' } }],
    },
  ],
};
