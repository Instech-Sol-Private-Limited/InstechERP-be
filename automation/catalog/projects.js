// What the Project Management department offers to automations. Prices are never part of it.
const ChangeRequest = require('../../models/ChangeRequest');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const { describeProject, describeTask } = require('../../utils/projects/events');

const text = (key, label) => ({ key, label, type: 'text' });
const date = (key, label) => ({ key, label, type: 'date' });
const number = (key, label) => ({ key, label, type: 'number' });
const choice = (key, label, options) => ({ key, label, type: 'choice', options: options.map(([value, name]) => ({ value, label: name })) });

const MANAGERS = { key: 'projectManagers', label: "The project's managers" };
// Only the people who run projects can open these pages.
const pages = { link: '/delivery?tab=overview', portalLink: '/portal?tab=work', roleLinks: { hr: '', accountant: '', bd_manager: '' } };
const TASK = {
  ...pages, group: 'Project tasks', recordLabel: 'Task', people: [MANAGERS],
  fields: [text('project', 'Project'), choice('kind', 'Kind', [['task', 'Task'], ['bug', 'Bug'], ['change', 'Agreed change']]), choice('priority', 'Priority', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']]), date('due', 'Due date')],
};
const SUPPORT = '/delivery?tab=support&view=plans';
const PROJECT = { ...pages, group: 'Project delivery', about: 'none', recordLabel: 'Project name', people: [MANAGERS], fields: [] };
// The BD who won a project hears how it ends, and what the client is asked for on top.
const forBd = (find) => ({ portalLink: '/delivery?tab=projects', roleLinks: { hr: '', accountant: '' }, people: [MANAGERS, { key: 'bd', label: 'The BD who won the project', find }] });
const projectBd = forBd(({ event }) => Project.distinct('bd', { _id: event.record.id }));
const CHANGE = { ...pages, group: 'Scope changes', about: 'none', recordLabel: 'Change', people: [MANAGERS, { key: 'requester', label: 'Whoever asked for it' }], fields: [text('project', 'Project'), number('hours', 'Hours'), number('extraDays', 'Extra days')] };

const changeBd = forBd(async ({ event }) => Project.distinct('bd', { _id: { $in: await ChangeRequest.distinct('project', { _id: event.record.id }) } }));

// Milestones and materials of active projects that fall on a day.
async function onPlans(owner, list, day, view, extra) {
  const plans = await ProjectPlan.find({ owner, [list]: { $elemMatch: { due: day, doneOn: null } } }).lean();
  const projects = await Project.find({ _id: { $in: plans.map((p) => p.project) }, status: 'active' }).select('name projectManagers').lean();
  return plans.flatMap((plan) => {
    const project = projects.find((p) => String(p._id) === String(plan.project));
    return project ? plan[list].filter((i) => i.due === day && !i.doneOn).map((i) => { const d = describeProject(project, view, extra(i)); return { ...d, record: { ...d.record, kind: list, id: i._id } }; }) : [];
  });
}

module.exports = {
  triggers: [
    { ...TASK, key: 'pm.task.assigned', label: 'A task is given to someone' },
    { ...TASK, key: 'pm.task.blocked', label: 'A task is blocked', fields: [...TASK.fields, text('reason', 'What it is waiting for')] },
    { ...TASK, key: 'pm.task.handed_in', label: 'A task is ready to check' },
    { ...TASK, key: 'pm.task.returned', label: 'A check sends a task back', fields: [...TASK.fields, text('note', 'What has to change')] },
    { ...TASK, key: 'pm.task.done', label: 'A task is finished' },
    {
      ...TASK, key: 'pm.task.due', kind: 'date', label: 'An unfinished task is due',
      find: async ({ owner, day }) => (await ProjectTask.find({ owner, due: day, status: { $in: ['todo', 'in_progress'] } }).populate('project', 'name status projectManagers').lean()).filter((t) => t.project?.status === 'active').map((t) => describeTask(t, t.project)),
    },
    { ...PROJECT, key: 'pm.brief.agreed', label: 'The brief is agreed' },
    { ...PROJECT, key: 'pm.milestone.done', label: 'A milestone is reached', fields: [text('milestone', 'Milestone'), date('due', 'Due date')] },
    { ...PROJECT, key: 'pm.milestone.due', kind: 'date', label: 'An open milestone is due', fields: [text('milestone', 'Milestone'), date('due', 'Due date')], find: ({ owner, day }) => onPlans(owner, 'milestones', day, 'plan', (m) => ({ milestone: m.title, due: m.due })) },
    { ...PROJECT, key: 'pm.material.received', label: 'The client sends something you were waiting for', fields: [text('material', 'What')] },
    { ...PROJECT, key: 'pm.material.due', kind: 'date', label: 'Something from the client is due', fields: [text('material', 'What'), date('due', 'Due date')], find: ({ owner, day }) => onPlans(owner, 'materials', day, 'brief', (m) => ({ material: m.title, due: m.due })) },
    { ...PROJECT, key: 'pm.risk.added', label: 'A risk is added', fields: [text('risk', 'Risk'), choice('impact', 'Impact', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])] },
    { ...PROJECT, key: 'pm.update.sent', label: 'A client update is saved' },
    { ...PROJECT, key: 'pm.project.delivered', label: 'A project is delivered', ...projectBd },
    { ...PROJECT, key: 'pm.project.accepted', label: 'The client accepts a project', ...projectBd },
    {
      ...PROJECT, key: 'pm.support.ends', kind: 'date', label: 'The support period ends', ...projectBd, portalLink: SUPPORT,
      find: async ({ owner, day }) => (await ProjectPlan.find({ owner, supportUntil: day }).populate('project', 'name status projectManagers bd').lean()).filter((p) => ['active', 'completed'].includes(p.project?.status))
        .map(({ project: p }) => { const d = describeProject(p, 'launch'); return { ...d, record: { ...d.record, link: SUPPORT }, people: { ...d.people, bd: p.bd } }; }),
    },
    { ...CHANGE, key: 'pm.change.waiting', label: 'A scope change needs approval' },
    { ...CHANGE, key: 'pm.change.approved', label: 'A scope change is approved', ...changeBd, people: [...CHANGE.people, changeBd.people[1]] },
    { ...CHANGE, key: 'pm.change.rejected', label: 'A scope change is not approved' },
    { ...CHANGE, key: 'pm.change.accepted', label: 'The client agrees to a change' },
    { ...CHANGE, key: 'pm.change.declined', label: 'The client says no to a change' },
  ],
  templates: [
    {
      key: 'pm-assigned', group: 'Project tasks', name: 'Tell people about a new task', description: 'Notifies whoever gets a project task.',
      trigger: { key: 'pm.task.assigned' },
      steps: [{ action: 'notify', config: { to: ['employee'], title: 'New task: {{record}}', message: 'Project: {{project}}. Due: {{due}}.' } }],
    },
    {
      key: 'pm-check', group: 'Project tasks', name: 'Task ready to check', description: 'Tells the project managers as soon as someone hands in a task.',
      trigger: { key: 'pm.task.handed_in' },
      steps: [{ action: 'notify', config: { to: ['person:projectManagers'], title: 'Ready to check: {{record}}', message: '{{employee.name}} handed it in. Project: {{project}}.' } }],
    },
    {
      key: 'pm-returned', group: 'Project tasks', name: 'Task was sent back', description: 'Tells the developer what has to change.',
      trigger: { key: 'pm.task.returned' },
      steps: [{ action: 'notify', config: { to: ['employee'], title: 'Please change: {{record}}', message: '{{note}}' } }],
    },
    {
      key: 'pm-blocked', group: 'Project tasks', name: 'Task is blocked', description: 'Asks the project managers to clear the way within a day.',
      trigger: { key: 'pm.task.blocked' },
      steps: [{ action: 'task', config: { to: ['person:projectManagers'], title: 'Unblock: {{record}}', details: '{{employee.name}} is waiting for: {{reason}}. Project: {{project}}.', dueInDays: 1 } }],
    },
    {
      key: 'pm-due', group: 'Project tasks', name: 'Task due tomorrow', description: 'Reminds the developer the day before.',
      trigger: { key: 'pm.task.due', config: { when: 'before', days: 1, time: '09:30' } },
      steps: [{ action: 'notify', config: { to: ['employee'], title: 'Due tomorrow: {{record}}', message: 'Project: {{project}}. If it will not be ready, tell your project manager today.' } }],
    },
    {
      key: 'pm-milestone', group: 'Project delivery', name: 'Milestone coming up', description: 'Reminds the project managers three days before.',
      trigger: { key: 'pm.milestone.due', config: { when: 'before', days: 3, time: '09:00' } },
      steps: [{ action: 'notify', config: { to: ['person:projectManagers'], title: '{{record}}: {{milestone}} is due on {{due}}', message: 'Check that the open tasks will be ready.' } }],
    },
    {
      key: 'pm-weekly', group: 'Project delivery', name: 'Friday client updates', description: 'Gives every project manager a task to send the weekly updates.',
      trigger: { key: 'schedule', config: { every: 'week', weekday: 5, time: '11:00' } },
      steps: [{ action: 'task', config: { to: ['role:project_manager'], title: 'Send this week\'s client updates', details: 'Open each project, go to Client updates, and send one for every active project.', dueInDays: 0 } }],
    },
    {
      key: 'pm-change', group: 'Scope changes', name: 'Scope change needs approval', description: 'Tells the Operations Manager as soon as one is waiting.',
      trigger: { key: 'pm.change.waiting' },
      steps: [{ action: 'notify', config: { to: ['role:operations_manager'], title: 'Scope change to approve: {{record}}', message: 'Project: {{project}}. Hours: {{hours}}. Extra days: {{extraDays}}.' } }],
    },
    {
      key: 'pm-invoice', group: 'Scope changes', name: 'Invoice an agreed change', description: 'Gives Accounts a task when the client says yes.',
      trigger: { key: 'pm.change.accepted' },
      steps: [{ action: 'task', config: { to: ['role:accountant'], title: 'Invoice the change on {{project}}', details: '{{record}}. The agreed price is on the project page, under Payments.', dueInDays: 2 } }],
    },
    {
      key: 'pm-delivered', group: 'Project delivery', name: 'Project is delivered', description: 'Asks for the client\'s acceptance and tells Accounts to send the final invoice.',
      trigger: { key: 'pm.project.delivered' },
      steps: [
        { action: 'task', config: { to: ['person:projectManagers'], title: 'Ask the client to accept {{record}}', details: 'Ask for a rating and a review too, and fill in the handover.', dueInDays: 3 } },
        { action: 'task', config: { to: ['role:accountant'], title: 'Final invoice for {{record}}', details: 'The project is delivered. Check what has not been invoiced yet.', dueInDays: 2 } },
      ],
    },
  ],
};
