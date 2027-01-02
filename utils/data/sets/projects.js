// Projects and development.
const BugReport = require('../../../models/BugReport');
const ChangeRequest = require('../../../models/ChangeRequest');
const CodeReview = require('../../../models/CodeReview');
const DailyUpdate = require('../../../models/DailyUpdate');
const DeveloperSkill = require('../../../models/DeveloperSkill');
const PaymentStage = require('../../../models/PaymentStage');
const Project = require('../../../models/Project');
const ProjectAssignment = require('../../../models/ProjectAssignment');
const ProjectNote = require('../../../models/ProjectNote');
const ProjectPlan = require('../../../models/ProjectPlan');
const ProjectTask = require('../../../models/ProjectTask');
const ProjectUpdate = require('../../../models/ProjectUpdate');
const Release = require('../../../models/Release');
const Sprint = require('../../../models/Sprint');
const TechNote = require('../../../models/TechNote');
const TechSheet = require('../../../models/TechSheet');
const TestCase = require('../../../models/TestCase');
const TestRun = require('../../../models/TestRun');
const TimeLog = require('../../../models/TimeLog');
const User = require('../../../models/User');
const { recalcProjectFinancials } = require('../../projectOps');
const { projectFilter, runsProjects } = require('../../projects/access');
const { projectsFor, runsBd, runsAccounts, worksInBd } = require('../../bd/access');
const { FEES } = require('../../bd/leads');
const { col, fail, full, is, may, notLater, own, parts, todayKey } = require('./kit');

const GROUP = 'Projects';
const DEV = 'Development';
// The records of the projects somebody may open.
const onProjects = async (req) => ({ ...own(req), project: { $in: await Project.find(await projectFilter(req)).distinct('_id') } });
const project = col('project', 'Project', 'new');
const runs = { see: runsProjects, bring: runsProjects, scope: onProjects, noPasswords: true };
const byMe = (field) => (req) => ({ [field]: req.user._id });
const link = (value) => { if (value && !/^https?:\/\/\S+$/.test(value)) throw fail(400, 'A link starts with https://'); };

module.exports = [
  {
    key: 'projects', label: 'Projects', group: GROUP, model: Project, days: 'startDate', noPasswords: true,
    see: (user) => runsProjects(user) || worksInBd(user) || runsAccounts(user),
    bring: (user) => is('admin')(user) && may(user, 'projects'),
    scope: projectFilter, same: ['name'],
    columns: [
      col('name', 'Name'), col('clientName', 'Client'), col('clientEmail', 'Client email', 'price'), col('platform', 'Platform'), col('type', 'Paid'), col('currency', 'Currency', 'price new'), col('hourlyRate', 'Hourly rate', 'price'), col('fixedAmount', 'Fixed price', 'price'), col('serviceFeePercent', 'Platform fee %', 'price'), col('taxPercent', 'Tax %', 'price'),
      col('status', 'Status'), col('deliveryStage', 'Stage'), col('healthStatus', 'Health'), col('priority', 'Priority'), col('completionPercent', 'Done %'), col('startDate', 'Start'), col('deadline', 'Deadline', 'new'), col('endDate', 'End'), col('projectManagers', 'Project managers'), col('bd', 'Won by'), col('description', 'Description'), col('tags', 'Tags'),
      col('operationalHours', 'Hours worked', 'read'), col('totalEarned', 'Earned', 'read price'), col('totalFees', 'Fees', 'read price'), col('netEarned', 'Earned after fees', 'read price'),
    ],
    start: (req) => ({ user: req.user._id }),
    async check(doc, { given, isNew, req }) {
      if (isNew && !given.has('serviceFeePercent')) doc.serviceFeePercent = FEES[doc.platform] || 0;
      if (doc.isModified('projectManagers') && doc.projectManagers.length) {
        const known = await User.countDocuments({ _id: { $in: doc.projectManagers }, role: 'project_manager', companyOwner: req.companyOwnerId });
        if (known !== new Set(doc.projectManagers.map(String)).size) throw fail(400, 'Project managers need the login of a project manager');
      }
      if (doc.isModified('bd') && doc.bd && !(await User.exists({ _id: doc.bd, role: { $in: ['bd', 'bd_manager'] } }))) throw fail(400, '"Won by" has to be somebody from the BD team');
    },
    async after(rows, req) {
      for (const { doc, isNew } of rows) {
        if (isNew) await ProjectPlan.updateOne({ project: doc._id }, { $setOnInsert: { owner: req.companyOwnerId, project: doc._id } }, { upsert: true });
        await recalcProjectFinancials(doc._id, req.companyOwnerId);
      }
    },
  },
  {
    ...runs, key: 'plans', label: 'Project briefs and milestones', group: GROUP, model: ProjectPlan, same: ['project'], upsert: true,
    about: 'Fills the plan of a project that is already here. Milestones only come in while it has none.',
    columns: [
      project, col('brief.overview', 'Overview'), col('brief.design', 'Design'), col('brief.included', 'Included', 'lines'), col('brief.excluded', 'Not included', 'lines'), col('brief.notes', 'Notes'), col('brief.technology', 'Technology'), col('brief.website', 'Website'), col('brief.channel', 'Spoken to on'), col('brief.access', 'Who has the logins'), parts('brief.links', 'Links', ['label', 'url']),
      parts('milestones', 'Milestones', ['title', 'startOn', 'due', 'doneOn', 'note']), parts('materials', 'Needed from the client', ['title', 'due', 'doneOn', 'note']), parts('risks', 'Risks', ['title', 'likelihood', 'impact', 'response', 'doneOn']), parts('checklist', 'Launch checklist', ['title', 'group', 'doneOn']),
      col('agreedOn', 'Brief agreed on', 'read'), col('deliveredOn', 'Delivered on', 'read'), col('acceptedOn', 'Accepted on', 'read'), col('supportUntil', 'Support until', 'read'), col('support.kind', 'Kind of support', 'read'), col('support.hours', 'Support hours a month', 'read'), col('rating', 'Client rating', 'read'), col('feedback', 'Client feedback', 'read'), col('lessons', 'Lessons'),
    ],
    async check(doc) {
      if (doc.agreedOn && (doc.isModified('brief.included') || doc.isModified('brief.excluded'))) throw fail(400, 'This brief is agreed. Use a scope change for what is in and out');
      if (doc.isModified('milestones')) doc.milestones.forEach((m) => { m.planned ||= m.due; });
    },
  },
  {
    ...runs, key: 'assignments', label: 'Who works on which project', group: GROUP, model: ProjectAssignment, same: ['project', 'employee'],
    columns: [project, col('employee', 'Employee', 'new'), col('roleTitle', 'Role'), col('allocationPercent', 'Time %'), col('status', 'Status'), col('startDate', 'From'), col('endDate', 'Until'), col('notes', 'Notes')],
    start: byMe('createdBy'),
  },
  {
    ...runs, key: 'tasks', label: 'Project tasks', group: GROUP, model: ProjectTask, days: 'due', same: ['project', 'title'],
    columns: [
      project, col('title', 'Task'), col('details', 'Details'), col('kind', 'Kind', 'new'), col('work', 'Kind of work'), col('milestone', 'Milestone', '', { ref: 'Milestone' }), col('assignee', 'Assigned to'), col('priority', 'Priority'), col('sprint', 'Sprint'), col('estimateHours', 'Estimate (hours)'), col('due', 'Due'),
      col('status', 'Status'), col('blocked', 'Waiting for'), col('link', 'Link'), col('doneAt', 'Done', 'read time'), col('createdAt', 'Added', 'read time'),
    ],
    start: byMe('createdBy'),
    // Saving a finished task the usual way would stamp it with today's date, and nobody knows when it was done.
    insert: true,
    async check(doc, { isNew }) {
      link(doc.link);
      if (isNew && doc.kind === 'bug') throw fail(400, 'Bring bugs in with the list "Bugs"');
    },
  },
  {
    ...runs, key: 'sprints', label: 'Sprints', group: GROUP, model: Sprint, same: ['project', 'name'],
    columns: [project, col('name', 'Name'), col('goal', 'Goal'), col('startOn', 'Starts'), col('endOn', 'Ends'), col('status', 'Status', 'new'), col('finishedOn', 'Finished', 'read'), col('result.tasks', 'Tasks', 'read'), col('result.done', 'Tasks done', 'read')],
    start: byMe('createdBy'),
    async check(doc, { isNew }) {
      if (isNew && doc.status === 'active') throw fail(400, 'Bring it in as planned, and start it on the scrum board');
    },
  },
  {
    ...runs, key: 'time-logs', label: 'Time logs', group: GROUP, model: TimeLog, days: 'date', same: ['project', 'employee', 'date', 'taskTitle', 'hours'], repeat: true,
    columns: [project, col('employee', 'Employee'), col('date', 'Day'), col('hours', 'Hours'), col('taskTitle', 'Work'), col('taskDetails', 'Details'), col('task', 'Task'), col('blockers', 'Blockers'), col('deliverableLink', 'Link'), col('status', 'Status'), col('reviewNote', 'Answer')],
    start: (req) => ({ loggedBy: req.user._id, status: 'approved' }),
    async check(doc) { link(doc.deliverableLink); },
  },
  {
    key: 'scope-changes', label: 'Scope changes', group: GROUP, model: ChangeRequest, days: 'createdAt', see: runsProjects, scope: onProjects, why: 'A scope change gets its price and its approval in the ERP.',
    columns: [project, col('title', 'Change'), col('details', 'Details'), col('hours', 'Hours'), col('extraDays', 'Extra days'), col('status', 'Status'), col('price', 'Price', 'price'), col('currency', 'Currency', 'price'), col('comment', 'Comment'), col('createdBy', 'Asked by'), col('createdAt', 'Asked on', 'time')],
  },
  {
    key: 'project-notes', label: 'Notes between BD and project managers', group: GROUP, model: ProjectNote, days: 'createdAt', see: is('admin'), why: 'A note is written to somebody, who then gets it.',
    columns: [project, col('lead', 'Client'), col('kind', 'Kind'), col('from', 'From'), col('to', 'To'), col('by', 'Written by'), col('text', 'Text'), col('due', 'Due'), col('status', 'Status'), parts('replies', 'Replies', ['day', ['by', 'User'], 'text']), col('createdAt', 'Written on', 'time')],
  },
  {
    ...runs, key: 'client-updates', label: 'Updates to clients', group: GROUP, model: ProjectUpdate, days: 'day', same: ['project', 'day'],
    columns: [project, col('day', 'Day', 'day'), col('health', 'Health'), col('summary', 'Summary'), col('done', 'Done'), col('next', 'Next'), col('needed', 'Needed from the client'), col('by', 'Written by', 'read')],
    start: (req) => ({ by: req.user._id, day: todayKey() }),
  },
  {
    key: 'payment-stages', label: 'Payment milestones', group: 'BD', model: PaymentStage, days: 'due', see: (user) => worksInBd(user) || runsAccounts(user), bring: runsBd,
    scope: async (req) => ({ ...own(req), project: { $in: await Project.find(await projectsFor(req)).distinct('_id') } }), same: ['project', 'title', 'amount', 'week'],
    columns: [project, col('title', 'For'), col('about', 'Details'), col('amount', 'Amount'), col('currency', 'Currency'), col('milestone', 'Milestone', '', { ref: 'Milestone' }), col('due', 'Due'), col('week', 'Week'), col('hours', 'Hours'), col('readyOn', 'Ready on'), col('requestedOn', 'Asked for on'), col('invoice', 'Invoice', 'read')],
    async check(doc, { isNew }) {
      if (!isNew && (doc.payment || doc.invoice) && ['amount', 'currency'].some((k) => doc.isModified(k))) throw fail(400, 'This is already on an invoice or paid');
    },
  },
  {
    key: 'code-reviews', label: 'Code reviews', group: DEV, model: CodeReview, days: 'createdAt', see: runsProjects, scope: onProjects, why: 'A review is asked for and answered in the ERP.',
    columns: [project, col('title', 'Change'), col('link', 'Link'), col('task', 'Task'), col('author', 'Written by'), col('reviewer', 'Reviewed by'), col('status', 'Status'), parts('rounds', 'Rounds', ['askedAt', 'answeredAt', 'ok', 'note']), col('closedAt', 'Closed', 'time')],
  },
  {
    ...runs, key: 'bugs', label: 'Bugs', group: DEV, model: BugReport, days: 'createdAt', same: ['project', 'task.title'],
    changes: 'A bug that is in the ERP is changed on the Bugs page',
    // The work on a bug is a task, so both are made.
    populate: { path: 'task', select: 'title status assignee due priority' },
    columns: [
      project, ...[['title', 'Bug'], ['status', 'Status'], ['priority', 'Priority'], ['assignee', 'Assigned to'], ['due', 'Due']].map(([path, label]) => col(`task.${path}`, label, 'outside', { from: [ProjectTask, path] })),
      col('severity', 'Severity'), col('steps', 'Steps'), col('expected', 'Expected'), col('actual', 'What happens'), col('where', 'Where'), col('foundBy', 'Found by'), col('cause', 'Cause'), col('reportedBy', 'Reported by', 'read'), col('createdAt', 'Reported on', 'read time'),
    ],
    start: byMe('reportedBy'),
    async check(doc, { outside, also, req }) {
      const task = new ProjectTask({ ...Object.fromEntries(Object.entries(outside).map(([path, value]) => [path.slice(5), value])), ...own(req), project: doc.project, kind: 'bug', createdBy: req.user._id });
      await task.validate();
      doc.task = task._id;
      also.push(task);
    },
  },
  {
    ...runs, key: 'test-cases', label: 'Test cases', group: DEV, model: TestCase, same: ['project', 'title', 'area'],
    columns: [project, col('title', 'What is tested'), col('area', 'Part'), col('steps', 'Steps'), col('expected', 'Expected')],
    start: byMe('createdBy'),
  },
  {
    key: 'test-runs', label: 'Test runs', group: DEV, model: TestRun, days: 'createdAt', see: runsProjects, scope: onProjects, why: 'A test run is done in the ERP, from the test cases.',
    columns: [project, col('title', 'Name'), col('release', 'Release'), col('where', 'Where'), parts('results', 'Results', ['title', 'area', 'result', 'note']), col('createdAt', 'Started', 'time'), col('finishedAt', 'Finished', 'time')],
  },
  {
    ...runs, key: 'releases', label: 'Releases', group: DEV, model: Release, days: 'plannedFor', same: ['project', 'version'],
    changes: 'A release that is in the ERP is changed on the Releases page',
    columns: [project, col('version', 'Version'), col('kind', 'Kind'), col('status', 'Status'), col('notes', 'What changes'), col('rollback', 'How to go back'), col('plannedFor', 'Planned for'), col('tasks', 'Tasks'), col('liveAt', 'Live since', 'time'), col('problem.what', 'Problem', 'read')],
    start: byMe('preparedBy'),
    async check(doc) {
      if (!['draft', 'live'].includes(doc.status)) throw fail(400, 'Bring it in as a draft, or as live when it already is');
      if (doc.status === 'live' && !doc.liveAt) throw fail(400, 'Write since when it is live');
    },
  },
  {
    ...runs, key: 'tech-notes', label: 'Technical notes', group: DEV, model: TechNote, same: ['project', 'title'],
    columns: [project, col('title', 'Title'), col('kind', 'Kind'), col('body', 'Note')],
    start: byMe('createdBy'),
  },
  {
    ...runs, key: 'tech-sheets', label: 'Technical details of projects', group: DEV, model: TechSheet, same: ['project'], upsert: true,
    columns: [project, col('repository', 'Code'), col('testSite', 'Test site'), col('liveSite', 'Live site'), col('stack', 'Technology'), col('setup', 'How to start'), col('branches', 'How code goes live'), col('reviewRequired', 'Needs a code review')],
  },
  {
    key: 'daily-updates', label: 'Daily updates', group: DEV, model: DailyUpdate, days: 'day', see: runsProjects, bring: full, same: ['employee', 'day'],
    columns: [col('employee', 'Employee', 'new'), col('day', 'Day', 'new day'), col('done', 'Done'), col('plan', 'Next'), col('blocked', 'Blocked by')],
    async check(doc) { notLater(doc.day, 'The day'); },
  },
  {
    key: 'skills', label: 'Skills', group: DEV, model: DeveloperSkill, see: runsProjects, bring: runsProjects, same: ['employee', 'name'],
    columns: [col('employee', 'Employee', 'new'), col('name', 'Skill', 'new'), col('level', 'Level (0 to 3)'), col('confirmed', 'Confirmed level', 'read'), col('confirmedBy', 'Confirmed by', 'read')],
    async check(doc, { isNew }) {
      doc.name = String(doc.name || '').replace(/\s+/g, ' ');
      doc.key = doc.name.toLowerCase();
      // A new level has to be confirmed again.
      if (!isNew && doc.isModified('level')) doc.set({ confirmed: null, confirmedBy: null });
    },
  },
];
