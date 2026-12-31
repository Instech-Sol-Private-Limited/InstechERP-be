// Tells the automations what happens on projects. No prices: these messages can go to anyone.
const { emitEvent } = require('../events');

const managersOf = (project) => (project?.projectManagers || []).map((m) => m._id || m);
const linkTo = (project, view) => `/delivery?tab=projects&open=${project._id || project}&view=${view}`;

// `task` with its project filled in.
const describeTask = (task, project) => ({
  employee: task.assignee?._id || task.assignee || null,
  record: { kind: 'project_task', id: task._id, label: task.title, link: linkTo(project, 'tasks') },
  data: { project: project.name, kind: task.kind, priority: task.priority, due: task.due, reason: task.blocked, note: task.checkNote },
  people: { projectManagers: managersOf(project) },
});
const taskEvent = (what, task, project, user) => emitEvent(`pm.task.${what}`, { owner: task.owner, actor: user?._id, ...describeTask(task, project) });

const describeProject = (project, view, extra = {}) => ({ record: { kind: 'project', id: project._id, label: project.name, link: linkTo(project, view) }, data: extra, people: { projectManagers: managersOf(project) } });
const projectNews = (what, project, owner, user, view, extra) => emitEvent(`pm.${what}`, { owner, actor: user?._id, ...describeProject(project, view, extra) });

const describeChange = (change, project) => ({ record: { kind: 'change', id: change._id, label: change.title, link: linkTo(project, 'changes') }, data: { project: project.name, hours: change.hours, extraDays: change.extraDays }, people: { projectManagers: managersOf(project), requester: change.createdBy } });
const changeEvent = (what, change, project, user) => emitEvent(`pm.change.${what}`, { owner: change.owner, actor: user?._id, ...describeChange(change, project) });

module.exports = { changeEvent, describeProject, describeTask, linkTo, projectNews, taskEvent };
