// Lists that only the people who run the company take out or bring in, and everybody's own.
const ActivityLog = require('../../../models/ActivityLog');
const AiUse = require('../../../models/AiUse');
const Automation = require('../../../models/Automation');
const AutomationRun = require('../../../models/AutomationRun');
const CompanyGoal = require('../../../models/CompanyGoal');
const Decision = require('../../../models/Decision');
const DataRequest = require('../../../models/DataRequest');
const MailTemplate = require('../../../models/MailTemplate');
const ManagerReport = require('../../../models/ManagerReport');
const Meeting = require('../../../models/Meeting');
const OfficeDocument = require('../../../models/OfficeDocument');
const Recognition = require('../../../models/Recognition');
const SystemLog = require('../../../models/SystemLog');
const Task = require('../../../models/Task');
const User = require('../../../models/User');
const { MANAGER_ROLES } = require('../../roles');
const { companyMembers } = require('../../projects/access');
const { fieldName, kindName } = require('../../records/names');
const { col, fail, full, notLater, own, parts, same } = require('./kit');

const GROUP = 'Company';
const ADMIN = 'Admin';

module.exports = [
  {
    key: 'goals', label: 'Company goals', group: GROUP, model: CompanyGoal, see: full, bring: full, same: ['quarter', 'title'],
    columns: [col('quarter', 'Quarter'), col('title', 'Goal'), col('why', 'Why'), col('lead', 'Led by'), col('unit', 'Unit'), col('start', 'Started at'), col('target', 'Target'), col('dropped', 'Dropped'), col('measure', 'Counted by the ERP', 'read'), parts('notes', 'Notes', ['day', 'value', 'text'])],
    start: (req) => ({ createdBy: req.user._id }),
    async check(doc) {
      if (doc.isModified('lead') && doc.lead && !(await User.exists({ _id: doc.lead, role: { $in: ['superadmin', ...MANAGER_ROLES] } }))) throw fail(400, 'A goal is led by a manager');
    },
  },
  {
    key: 'decisions', label: 'Decisions', group: GROUP, model: Decision, days: 'decidedOn', see: full, bring: full, same: ['title', 'decidedOn'],
    scope: async (req) => ({ ...own(req), $or: [{ by: req.user._id }, { shared: true }] }),
    columns: [col('title', 'Decision'), col('why', 'Why'), col('expected', 'Expected'), col('decidedOn', 'Decided on'), col('lookBackOn', 'Look back on'), col('result', 'How it went'), col('learned', 'Learned'), col('shared', 'Shared'), col('by', 'Decided by', 'read')],
    start: (req) => ({ by: req.user._id }),
    async check(doc, { req }) {
      if (!doc.isModified()) return;
      if (!same(doc.by, req.user)) throw fail(400, 'Only whoever wrote a decision can change it');
      notLater(doc.decidedOn, 'The day of the decision');
      if (doc.lookBackOn && doc.lookBackOn <= doc.decidedOn) throw fail(400, 'Look back on a day after the decision');
    },
  },
  {
    key: 'meetings', label: 'Meetings', group: GROUP, model: Meeting, days: 'start', see: full, why: 'A meeting takes a free hour in the calendar, so it is booked there.',
    columns: [col('title', 'About'), col('kind', 'Kind'), col('clientName', 'Client'), col('project', 'Project'), col('start', 'Starts', 'time'), col('end', 'Ends', 'time'), col('place', 'Where'), col('status', 'Status'), col('by', 'Asked by'), col('text', 'Details'), col('answer', 'Answer')],
  },
  {
    key: 'manager-reports', label: 'Reports and requests of managers', group: GROUP, model: ManagerReport, days: 'createdAt', see: full, why: 'A report is written to somebody, who then gets it.',
    columns: [col('by', 'From'), col('to', 'To'), col('kind', 'Kind'), col('title', 'Title'), col('text', 'Text'), col('project', 'Project'), col('due', 'Due'), col('status', 'Status'), col('decision', 'Decision'), parts('replies', 'Replies', [['by', 'User'], 'text']), col('createdAt', 'Sent on', 'time')],
  },
  {
    key: 'documents', label: 'List of documents', group: GROUP, model: OfficeDocument, days: 'createdAt', see: full, why: 'Word and PDF files are brought in and taken out on the Documents page.',
    columns: [col('number', 'Number'), col('name', 'Name'), col('area', 'Department'), col('recordName', 'About'), col('templateName', 'Template'), col('kind', 'Kind'), col('status', 'Status'), col('expiresOn', 'Runs out on'), col('createdBy', 'Made by'), col('createdAt', 'Made on', 'time')],
  },
  {
    key: 'to-do', label: 'To-do list', group: GROUP, model: Task, days: 'dueDate', see: full, bring: full, same: ['title', 'dueDate'],
    columns: [col('title', 'What'), col('details', 'Details'), col('assignees', 'For'), col('dueDate', 'Due', 'day'), col('status', 'Status', 'new'), col('employee', 'About'), col('kind', 'Kind', 'read'), col('automationName', 'Made by the automation', 'read'), col('comment', 'Answer', 'read'), col('closedBy', 'Finished by', 'read'), col('closedAt', 'Finished', 'read time')],
    async check(doc, { isNew }) {
      if (!doc.assignees.length) throw fail(400, 'Write who it is for');
      if (isNew && !['open', 'done'].includes(doc.status)) throw fail(400, 'A task is open or done');
    },
  },
  {
    key: 'thanks', label: 'Thanks and learning', group: GROUP, model: Recognition, days: 'day', see: full, why: 'These give points, so colleagues write them in the ERP.',
    columns: [col('kind', 'Kind'), col('person', 'For', '', { ref: 'Employee' }), col('by', 'From'), col('text', 'Text'), col('day', 'Day'), col('status', 'Status')],
  },
  {
    key: 'logins', label: 'Logins', group: ADMIN, model: User, see: full, scope: async (req) => ({ _id: { $in: await companyMembers(req.companyOwnerId) } }), why: 'A login needs a password that only its owner knows, so it is made in the ERP.',
    columns: [col('name', 'Name'), col('email', 'Email'), col('role', 'Role'), col('status', 'Status'), col('employee', 'Employee'), col('twoStepOn', 'Two-step sign-in'), col('createdAt', 'Made on', 'time')],
  },
  {
    key: 'email-templates', label: 'Email templates', group: ADMIN, model: MailTemplate, see: full, why: 'A template is checked while it is written, on the Email page.',
    scope: async (req) => ({ ...own(req), $or: [{ createdBy: req.user._id }, { audience: { $ne: 'me' } }] }),
    columns: [col('name', 'Name'), col('subject', 'Subject'), col('html', 'Text (HTML)'), col('about', 'Filled with'), col('audience', 'For'), col('roles', 'Roles'), col('createdBy', 'Written by')],
  },
  {
    key: 'automations', label: 'Automations', group: ADMIN, model: Automation, see: full, why: 'An automation is checked while it is built.',
    columns: [col('name', 'Name'), col('enabled', 'On'), col('trigger', 'Starts when', 'json'), col('match', 'Conditions needed'), col('conditions', 'Conditions', 'json'), col('steps', 'Steps', 'json'), col('runCount', 'Times run'), col('lastRunAt', 'Last run', 'time')],
  },
  {
    key: 'automation-runs', label: 'History of automations', group: ADMIN, model: AutomationRun, days: 'createdAt', see: full, why: 'The ERP writes this itself.',
    columns: [col('automationName', 'Automation'), col('event.type', 'Because of'), col('status', 'Status'), parts('log', 'What it did', ['action', 'status', 'message']), col('createdAt', 'Started', 'time')],
  },
  {
    key: 'ai-use', label: 'Use of AI', group: ADMIN, model: AiUse, days: 'createdAt', see: full, why: 'The ERP writes this itself.',
    columns: [col('user', 'Who'), col('feature', 'For'), col('createdAt', 'When', 'time')],
  },
  {
    key: 'data-requests', label: 'Exports and imports', group: ADMIN, model: DataRequest, days: 'createdAt', see: full, why: 'The ERP writes this itself.',
    columns: [col('kind', 'Kind'), col('label', 'List'), col('by', 'Who'), col('count', 'Rows'), col('note', 'For'), col('status', 'Status'), col('answeredBy', 'Answered by'), col('downloads', 'Downloads'), col('createdAt', 'Asked on', 'time')],
  },
  {
    key: 'activity', label: 'Activity log', group: ADMIN, model: ActivityLog, days: 'at', see: full, why: 'The ERP writes this itself.',
    scope: async (req) => ({ owner: { $in: [req.companyOwnerId, null] }, privateTo: { $in: [null, req.user._id] } }),
    columns: [col('at', 'When', 'time'), col('byName', 'Who'), col('action', 'What'), col('model', 'Kind', '', { get: (e) => e.model && kindName(e.model) }), col('count', 'Records'), col('items', 'Names', 'lines', { get: (e) => e.items.map((i) => i.label).filter(Boolean) }), col('changes', 'Changed fields', '', { get: (e) => [...new Set(e.items.flatMap((i) => (i.changes || []).map((c) => fieldName(c.path))))].join(', ') }), col('ip', 'Internet address')],
  },
  {
    key: 'system-log', label: 'System log', group: ADMIN, model: SystemLog, days: 'at', see: full, scope: async () => ({}), why: 'The ERP writes this itself.',
    columns: [col('at', 'When', 'time'), col('level', 'Level'), col('message', 'Event'), col('error', 'Error')],
  },
];
