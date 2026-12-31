// What somebody who leaves still has on their hands, and giving it to somebody else in one go.
const Employee = require('../../models/Employee');
const Journey = require('../../models/Journey');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectTask = require('../../models/ProjectTask');
const Task = require('../../models/Task');
const User = require('../../models/User');
const { companyMembers } = require('../projects/access');
const { tellEmployees, tellUsers } = require('../notify');
const { fail } = require('./access');

const BD_ROLES = ['bd', 'bd_manager'];
const OPEN_TASK = { $in: ['todo', 'in_progress', 'review'] };

// Kinds of work, each with who can take it over. `rows` never mention a price.
async function load(owner, employee) {
  const members = await companyMembers(owner);
  const logins = await User.find({ employee: employee._id }).distinct('_id');
  const active = { user: { $in: members }, status: { $in: ['active', 'paused'] } };
  const [tasks, managed, won, leads, todos, team] = await Promise.all([
    ProjectTask.find({ owner, assignee: employee._id, status: OPEN_TASK }).select('title due project').populate('project', 'name status').sort('due').lean(),
    Project.find({ ...active, projectManagers: { $in: logins } }).select('name deadline').sort('name').lean(),
    Project.find({ ...active, bd: { $in: logins } }).select('name').sort('name').lean(),
    // A won client counts until it is handed over.
    Lead.find({ owner, bd: { $in: logins }, $or: [{ status: { $in: Lead.OPEN } }, { status: 'won', project: null }] }).select('clientName followUpOn').sort('clientName').lean(),
    // Something that others were asked too stays with them.
    Task.find({ owner, status: 'open', kind: 'task', assignees: { $in: logins } }).select('title dueDate').sort('dueDate').lean(),
    Employee.find({ manager: { $in: logins }, status: 'active' }).select('employeeName').sort('employeeName').lean(),
  ]);
  return { logins, tasks: tasks.filter((t) => ['active', 'paused'].includes(t.project?.status)), managed, won, leads, todos, team };
}

const KINDS = {
  tasks: { label: 'Project tasks', takes: 'employee', row: (t) => ({ title: t.title, detail: t.project.name, day: t.due }) },
  managed: { label: 'Projects they run', takes: ['project_manager'], row: (p) => ({ title: p.name, day: p.deadline ? p.deadline.toISOString().slice(0, 10) : null }) },
  clients: { label: 'Clients and projects they won', takes: BD_ROLES },
  todos: { label: 'To-do list', takes: 'user', row: (t) => ({ title: t.title, day: t.dueDate || null }) },
  team: { label: 'People they manage', takes: 'manager', row: (e) => ({ title: e.employeeName }) },
};
const rowsOf = (work, kind) => (kind === 'clients' ? [...work.leads.map((l) => ({ title: l.clientName, day: l.followUpOn })), ...work.won.map((p) => ({ title: p.name, detail: 'Project' }))] : work[kind].map(KINDS[kind].row));

const MANAGERS = ['project_manager', 'bd_manager', 'hr', 'accountant', 'operations_manager'];

async function openWork(owner, employee) {
  const work = await load(owner, employee);
  const kinds = Object.keys(KINDS).map((key) => ({ key, label: KINDS[key].label, rows: rowsOf(work, key) })).filter((k) => k.rows.length);
  if (!kinds.length) return { kinds };
  const leaving = await Journey.find({ owner, kind: 'offboarding', status: 'active' }).distinct('employee');
  const [people, users] = await Promise.all([
    Employee.find({ owner, status: 'active', _id: { $nin: [...leaving, employee._id] } }).select('employeeName designation').sort('employeeName').lean(),
    User.find({ $or: [{ _id: owner }, { companyOwner: owner }], status: 'active', employee: { $nin: [...leaving, employee._id] } }).select('name role').sort('name').lean(),
  ]);
  const candidates = (takes) => {
    if (takes === 'employee') return people.map((p) => ({ _id: p._id, name: p.employeeName, detail: p.designation }));
    return users.filter((u) => takes === 'user' || (takes === 'manager' ? MANAGERS : takes).includes(u.role)).map((u) => ({ _id: u._id, name: u.name }));
  };
  return { kinds: kinds.map((k) => ({ ...k, people: candidates(KINDS[k.key].takes) })) };
}

// `to` says who gets which kind: { tasks: employee, managed: user, … }.
async function handOver({ owner, employee, to, user }) {
  const offered = (await openWork(owner, employee)).kinds;
  const chosen = offered.filter((k) => to?.[k.key]).map((k) => {
    const person = k.people.find((p) => String(p._id) === String(to[k.key]));
    if (!person) throw fail(400, `Choose somebody from the list for “${k.label}”.`);
    return { ...k, person: person._id };
  });
  if (!chosen.length) throw fail(400, 'Choose who gets the work.');
  const work = await load(owner, employee);
  const ids = (list) => ({ $in: list.map((x) => x._id) });
  const from = { $in: work.logins };
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const told = new Map(); // one message for each person, however much they get
  const tell = (who, isEmployee, what) => told.set(`${who}`, { isEmployee, parts: [...(told.get(`${who}`)?.parts || []), what] });

  for (const { key, person } of chosen) {
    if (key === 'tasks') {
      await ProjectTask.updateMany({ _id: ids(work.tasks), assignee: employee._id }, { assignee: person });
      // They need to be on the project to see its tasks and log time.
      const projects = [...new Set(work.tasks.map((t) => String(t.project._id)))];
      const on = (await ProjectAssignment.find({ employee: person, project: { $in: projects }, status: 'active' }).distinct('project')).map(String);
      const old = await ProjectAssignment.find({ employee: employee._id, project: { $in: projects }, status: 'active' }).lean();
      for (const project of projects.filter((p) => !on.includes(p))) {
        const was = old.find((a) => String(a.project) === project);
        if (was) await ProjectAssignment.create({ owner, project, employee: person, roleTitle: was.roleTitle, allocationPercent: was.allocationPercent, createdBy: user._id });
      }
      tell(person, true, { text: count(work.tasks.length, 'project task'), link: '/portal?tab=work' });
    } else if (key === 'managed') {
      await Project.updateMany({ _id: ids(work.managed) }, { $addToSet: { projectManagers: person } });
      await Project.updateMany({ _id: ids(work.managed) }, { $pull: { projectManagers: from } });
      tell(person, false, { text: `${count(work.managed.length, 'project')} to run`, link: '/delivery?tab=projects' });
    } else if (key === 'clients') {
      await Lead.updateMany({ _id: ids(work.leads), bd: from }, { bd: person });
      await Project.updateMany({ _id: ids(work.won), bd: from }, { bd: person });
      tell(person, false, { text: count(work.leads.length + work.won.length, 'client or project', 'clients and projects'), link: '/bd?tab=leads' });
    } else if (key === 'todos') {
      await Task.updateMany({ _id: ids(work.todos), status: 'open' }, { $addToSet: { assignees: person } });
      await Task.updateMany({ _id: ids(work.todos), status: 'open' }, { $pull: { assignees: from } });
      tell(person, false, { text: count(work.todos.length, 'task') + ' from the to-do list', link: '/tasks' });
    } else {
      await Employee.updateMany({ _id: ids(work.team), manager: from }, { manager: person });
      tell(person, false, { text: count(work.team.length, 'person', 'people') + ' in your team', link: '/dashboard/team' });
    }
  }
  for (const [who, { isEmployee, parts }] of told) {
    const what = { title: `You take over from ${employee.employeeName}`, message: `${parts.map((p) => p.text).join(', ')}. Given to you by ${user.name}.`, link: parts[0].link };
    await (isEmployee ? tellEmployees(owner, who, what) : tellUsers(owner, [who], what));
  }
  return { moved: chosen.reduce((n, k) => n + k.rows.length, 0) };
}

module.exports = { handOver, openWork };
