// What automations can start from in the parts of the ERP that were here before them.
//
// A trigger: { key, group, label, fields: [{ key, label, type: 'text' | 'number' | 'date' | 'choice', options }] }
//   kind        'event' (default): started by emitEvent(key, { owner, actor, employee, record, data, people }) in a route.
//               'date': find({ owner, day }) returns what falls on that day, as [{ employee, record, data, people }].
//   about       'none' when it is not about an employee. Otherwise their name, department and manager come by themselves.
//   recordLabel what the record's name is called in messages; null when that is only the employee's name again.
//   people      [{ key, label, find({ owner, event }) }] somebody else to reach; without find, their ids come with the event.
//   afterOnly   true for a date trigger the ERP can only know afterwards, such as somebody who did not come.
//   still       ({ owner, event }) says whether it is still true. Asked before something is emailed out of the company.
//   link, portalLink, roleLinks   see automation/links.js
const Employee = require('../../models/Employee');
const LeaveRequest = require('../../models/LeaveRequest');
const Project = require('../../models/Project');
const ProjectTask = require('../../models/ProjectTask');
const Task = require('../../models/Task');
const User = require('../../models/User');
const { projectEvent } = require('../../utils/recordEvents');
const { STAGES, STAGE_ROLE } = require('../../utils/approvalStages');

const NAMES = { qa: 'QA', hr: 'HR', upwork: 'Upwork', fiverr: 'Fiverr', on_track: 'On track' };
const options = (values) => values.map((value) => ({ value, label: NAMES[value] || (value.charAt(0).toUpperCase() + value.slice(1)).replaceAll('_', ' ') }));
const choice = (key, label, values) => ({ key, label, type: 'choice', options: options(values) });
const pathValues = (model, path) => model.schema.path(path).enumValues;

const dayRange = (day) => ({ $gte: new Date(`${day}T00:00:00Z`), $lt: new Date(Date.parse(`${day}T00:00:00Z`) + 86400000) });
const ofEmployee = (e, data = {}) => ({ employee: e._id, record: { kind: 'employee', id: e._id, label: e.employeeName }, data });

const PEOPLE = { group: 'Employees', recordLabel: null, link: '/hr?tab=employees', portalLink: '/portal?tab=overview', roleLinks: { project_manager: '/dashboard/team', bd_manager: '/dashboard/team', operations_manager: '/hr?tab=employees' } };
const statusOptions = pathValues(Employee, 'status');

const LEAVE = {
  group: 'Leave',
  recordLabel: null,
  link: '/dashboard/approvals',
  portalLink: '/portal?tab=leaves',
  fields: [
    choice('type', 'Type of leave', pathValues(LeaveRequest, 'type')),
    { key: 'days', label: 'Working days', type: 'number' },
    { key: 'startDate', label: 'First day', type: 'date' },
    { key: 'endDate', label: 'Last day', type: 'date' },
  ],
};
const EXPENSE = {
  group: 'Expense requests',
  about: 'none',
  recordLabel: 'What it is for',
  link: '/dashboard/approvals',
  portalLink: '/portal?tab=expenses',
  people: [{ key: 'requester', label: 'The person who asked' }],
  fields: [
    { key: 'requesterName', label: 'Who asked', type: 'text' },
    { key: 'category', label: 'Category', type: 'choice', options: options(['software', 'office', 'marketing', 'internet', 'equipment', 'tax', 'travel', 'utilities', 'rent', 'maintenance', 'other']) },
    { key: 'amount', label: 'Amount', type: 'number' },
    choice('currency', 'Currency', ['PKR', 'USD']),
  ],
};
EXPENSE.fields[3].options = [{ value: 'PKR', label: 'PKR' }, { value: 'USD', label: 'USD' }];

// Never any totals: these messages can go to people who may not see salaries.
const PAYROLL = {
  group: 'Payroll',
  about: 'none',
  recordLabel: null,
  link: '/hr?tab=requests',
  roleLinks: { project_manager: '', bd_manager: '', admin: '' },
  people: [{ key: 'preparer', label: 'Whoever prepared the sheet' }],
  fields: [{ key: 'month', label: 'Month (YYYY-MM)', type: 'text' }],
};

const PROJECT = {
  group: 'Projects',
  about: 'none',
  recordLabel: 'Project name',
  roleLinks: { project_manager: '/delivery?tab=projects', hr: '', bd_manager: '' },
  portalLink: '/portal?tab=work',
  people: [{ key: 'projectManagers', label: "The project's managers" }],
  fields: [
    choice('status', 'Status', pathValues(Project, 'status')),
    choice('stage', 'Delivery stage', pathValues(Project, 'deliveryStage')),
    choice('health', 'Health', pathValues(Project, 'healthStatus')),
    choice('priority', 'Priority', pathValues(Project, 'priority')),
    choice('platform', 'Platform', pathValues(Project, 'platform')),
    { key: 'clientName', label: 'Client', type: 'text' },
    { key: 'deadline', label: 'Deadline', type: 'date' },
  ],
};

// BD follows the projects it won on the same page as the project managers.
const BD = { key: 'bd', label: 'The BD who won the project', find: ({ event }) => Project.distinct('bd', { _id: event.record.id }) };
const FOR_BD = { link: '/delivery?tab=projects', portalLink: '/delivery?tab=projects', roleLinks: { hr: '', project_manager: '/delivery?tab=projects', bd_manager: '/delivery?tab=projects' } };

const companyMembers = (owner) => User.find({ $or: [{ _id: owner }, { companyOwner: owner }, { createdBy: owner }] }).distinct('_id');

const triggers = [
  { ...PEOPLE, key: 'people.employee_added', label: 'An employee is added' },
  { ...PEOPLE, key: 'people.employee_status_changed', label: "An employee's status changes", fields: [choice('status', 'New status', statusOptions), choice('previousStatus', 'Old status', statusOptions)] },
  {
    ...PEOPLE,
    key: 'people.joining_date',
    kind: 'date',
    label: 'Joining date',
    find: async ({ owner, day }) => (await Employee.find({ owner, status: 'active', dateOfJoining: dayRange(day) }).select('employeeName').lean()).map((e) => ofEmployee(e)),
  },
  {
    ...PEOPLE,
    key: 'people.work_anniversary',
    kind: 'date',
    label: 'Work anniversary',
    fields: [{ key: 'years', label: 'Years with the company', type: 'number' }],
    async find({ owner, day }) {
      const [year, monthDay] = [Number(day.slice(0, 4)), day.slice(5)];
      const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
      const matches = monthDay === '02-28' && !leap ? ['02-28', '02-29'] : [monthDay];
      const employees = await Employee.find({ owner, status: 'active', dateOfJoining: { $ne: null } }).select('employeeName dateOfJoining').lean();
      return employees
        .map((e) => [e, e.dateOfJoining.toISOString()])
        .filter(([, joined]) => matches.includes(joined.slice(5, 10)) && Number(joined.slice(0, 4)) < year)
        .map(([e, joined]) => ofEmployee(e, { years: year - Number(joined.slice(0, 4)) }));
    },
  },

  { ...LEAVE, key: 'leave.requested', label: 'Leave is requested' },
  {
    ...LEAVE,
    key: 'leave.approved',
    label: 'Leave is finally approved',
    people: [{
      key: 'taskManagers',
      label: 'Project managers whose tasks are due in those days',
      async find({ owner, event }) {
        const projects = await ProjectTask.distinct('project', { owner, assignee: event.employee, status: { $in: ['todo', 'in_progress'] }, due: { $gte: event.data.startDate, $lte: event.data.endDate } });
        return Project.distinct('projectManagers', { _id: { $in: projects }, status: 'active' });
      },
    }],
  },
  { ...LEAVE, key: 'leave.rejected', label: 'Leave is rejected or withdrawn' },
  {
    ...LEAVE,
    key: 'leave.starts',
    kind: 'date',
    label: 'Approved leave starts',
    find: async ({ owner, day }) => (await LeaveRequest.find({ owner, status: 'approved', startDate: day }).populate('employee', 'employeeName').lean())
      .filter((l) => l.employee)
      .map((l) => ({ employee: l.employee._id, record: { kind: 'leave', id: l._id, label: l.employee.employeeName }, data: l })),
  },

  { ...EXPENSE, key: 'expense.requested', label: 'Money is requested' },
  { ...EXPENSE, key: 'expense.approved', label: 'An expense request is finally approved' },
  { ...EXPENSE, key: 'expense.rejected', label: 'An expense request is rejected' },

  {
    key: 'approvals.waiting',
    group: 'Approvals',
    label: 'A request reaches the next approver',
    about: 'none',
    recordLabel: 'Request',
    link: '/dashboard/approvals',
    fields: [
      { key: 'kind', label: 'Kind of request', type: 'choice', options: [{ value: 'leave', label: 'Leave' }, { value: 'expense', label: 'Expense' }, { value: 'attendance', label: 'Attendance correction' }, { value: 'payroll', label: 'Salary question' }] },
      { key: 'stage', label: 'Step', type: 'choice', options: [{ value: 'manager', label: 'Manager' }, { value: 'hr', label: 'HR' }, { value: 'accounts', label: 'Accounts' }, { value: 'operations', label: 'Operations Manager' }].filter((o) => STAGES.includes(o.value)) },
      { key: 'requesterName', label: 'Who asked', type: 'text' },
    ],
    people: [{
      key: 'approvers',
      label: 'Whoever has to answer it',
      // The manager comes with the event; every other step belongs to a role.
      find: async ({ owner, event }) => (event.data.stage === 'manager' ? event.people.approvers : User.find({ companyOwner: owner, role: STAGE_ROLE[event.data.stage], status: 'active' }).distinct('_id')),
    }],
  },

  { ...PAYROLL, key: 'payroll.submitted', label: 'A salary sheet is sent for approval' },
  { ...PAYROLL, key: 'payroll.changes_requested', label: 'Changes to a salary sheet are requested' },
  { ...PAYROLL, key: 'payroll.approved', label: 'A salary sheet is approved' },
  { ...PAYROLL, key: 'payroll.rejected', label: 'A salary sheet is rejected' },
  { ...PAYROLL, key: 'payroll.paid', label: 'Salaries are marked as paid' },

  { ...PROJECT, key: 'projects.created', label: 'A project is added' },
  { ...PROJECT, key: 'projects.status_changed', label: "A project's status changes" },
  { ...PROJECT, key: 'projects.stage_changed', label: 'A project reaches another delivery stage' },
  { ...PROJECT, key: 'projects.health_changed', label: "A project's health changes", ...FOR_BD, people: [...PROJECT.people, BD] },
  {
    ...PROJECT,
    key: 'projects.deadline',
    kind: 'date',
    label: 'Project deadline',
    find: async ({ owner, day }) => (await Project.find({ user: { $in: await companyMembers(owner) }, status: 'active', deadline: dayRange(day) }).lean()).map(projectEvent),
  },

  {
    key: 'tasks.due',
    kind: 'date',
    group: 'Tasks',
    label: 'A task or approval is due and still open',
    about: 'none',
    recordLabel: 'Task',
    link: '/tasks',
    portalLink: '/tasks',
    people: [{ key: 'assignees', label: 'Whoever has to do it' }],
    find: async ({ owner, day }) => (await Task.find({ owner, status: 'open', dueDate: day }).select('title assignees').lean()).map((t) => ({ record: { kind: 'task', id: t._id, label: t.title }, people: { assignees: t.assignees } })),
  },

  { key: 'schedule', kind: 'schedule', group: 'Time', label: 'On a schedule', about: 'none' },
];

// Ready-made automations, offered as a starting point.
const templates = [
  {
    key: 'welcome', group: 'Employees', name: 'Welcome a new employee', description: 'Asks HR to prepare for them and tells their manager.',
    trigger: { key: 'people.employee_added' },
    steps: [
      { action: 'task', config: { to: ['role:hr'], title: 'Set up {{employee.name}}', details: 'Hand over their sign-in details, choose a shift and add them to the attendance device.', dueInDays: 2 } },
      { action: 'notify', config: { to: ['manager'], title: '{{employee.name}} is joining your team', message: 'Designation: {{employee.designation}}. Joining date: {{employee.joined}}.' } },
    ],
  },
  {
    key: 'three-months', group: 'Employees', name: 'Three-month check-in', description: 'Asks the manager to sit down with someone 90 days after they joined.',
    trigger: { key: 'people.joining_date', config: { when: 'after', days: 90, time: '09:00' } },
    steps: [{ action: 'task', config: { to: ['manager'], title: 'Three-month talk with {{employee.name}}', details: '{{employee.name}} joined on {{employee.joined}}. Talk about how it is going and add a review on the Team performance page.', dueInDays: 7 } }],
  },
  {
    key: 'anniversary', group: 'Employees', name: 'Work anniversary', description: 'Congratulates the employee and reminds their manager.',
    trigger: { key: 'people.work_anniversary', config: { when: 'on', time: '09:00' } },
    steps: [
      { action: 'notify', config: { to: ['employee'], title: 'Happy work anniversary, {{employee.name}}', message: 'Years with us: {{years}}. Thank you for your work.' } },
      { action: 'notify', config: { to: ['manager'], title: '{{employee.name}} has a work anniversary today', message: 'Years with the company: {{years}}.' } },
    ],
  },
  {
    key: 'approver', group: 'Approvals', name: 'Tell the approver', description: 'Notifies whoever has to answer a leave, expense, attendance or salary request next.',
    trigger: { key: 'approvals.waiting' },
    steps: [{ action: 'notify', config: { to: ['person:approvers'], title: 'Waiting for your answer: {{record}}', message: 'Asked by {{requesterName}}.' } }],
  },
  {
    key: 'leave-answer', group: 'Leave', name: 'Tell people their leave is approved', description: 'Notifies the employee as soon as the last approval is in.',
    trigger: { key: 'leave.approved' },
    steps: [{ action: 'notify', config: { to: ['employee'], title: 'Your leave is approved', message: '{{startDate}} to {{endDate}}. Working days: {{days}}.' } }],
  },
  {
    key: 'deadline', group: 'Projects', name: 'Project deadline coming up', description: 'Reminds the project managers three days before the deadline.',
    trigger: { key: 'projects.deadline', config: { when: 'before', days: 3, time: '09:00' } },
    steps: [{ action: 'notify', config: { to: ['person:projectManagers'], title: '{{record}} is due on {{deadline}}', message: 'Stage: {{stage}}. Health: {{health}}.' } }],
  },
  {
    key: 'blocked', group: 'Projects', name: 'Project is blocked', description: 'Asks its managers for a plan and tells the Operations Manager.',
    trigger: { key: 'projects.health_changed' },
    conditions: [{ field: 'health', op: 'is', value: 'blocked' }],
    steps: [
      { action: 'notify', config: { to: ['role:operations_manager'], title: '{{record}} is blocked', message: 'Stage: {{stage}}. Deadline: {{deadline}}.' } },
      { action: 'task', config: { to: ['person:projectManagers'], title: 'Write a plan to unblock {{record}}', dueInDays: 1 } },
    ],
  },
  {
    key: 'payroll-reminder', group: 'Payroll', name: 'Monthly payroll reminder', description: 'Reminds Accounts on the 25th to prepare the salary sheet.',
    trigger: { key: 'schedule', config: { every: 'month', monthDay: 25, time: '09:00' } },
    steps: [{ action: 'task', config: { to: ['role:accountant'], title: 'Prepare this month\'s salary sheet', details: 'Check attendance and leave first, then send the sheet for approval.', dueInDays: 3 } }],
  },
  {
    key: 'overdue', group: 'Tasks', name: 'Task is overdue', description: 'Reminds whoever has to do it the day after it was due.',
    trigger: { key: 'tasks.due', config: { when: 'after', days: 1, time: '09:00' } },
    steps: [{ action: 'notify', config: { to: ['person:assignees'], title: 'Overdue: {{record}}', message: 'It was due yesterday and is still open.' } }],
  },
];

module.exports = { triggers, templates };
