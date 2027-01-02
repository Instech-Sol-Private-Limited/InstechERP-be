// The steps every automation can use. Other parts of the ERP add their own through automation/catalog.
// run(ctx, config) returns { status: 'done' | 'skipped' | 'stop' | 'wait', message }. A step that waits also
// gives `resumeAt`, or `waitingTask` with `begin()`, which is called once the run is safely stored as waiting.
const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const Task = require('../models/Task');
const { todayKey } = require('../utils/calendar');
const { dayOf } = require('../utils/day');
const { isPortalRole } = require('../utils/roles');
const { check } = require('./conditions');
const { linkFor, linksOf } = require('./links');
const catalog = require('./catalog');
const { contactStep, emailTeam } = require('./email');

const names = (users) => (users.length > 4 ? `${users.slice(0, 3).map((u) => u.name).join(', ')} and ${users.length - 3} others` : users.map((u) => u.name).join(', '));

// What comes with every step that tells people something.
const BY_EMAIL = { key: 'email', label: 'Also send it by email', type: 'boolean' };

async function tell(owner, users, { title, message = '', links = null, link }) {
  if (users.length) await Notification.insertMany(users.map((u) => ({ owner, user: u._id, title: title.slice(0, 200), message: message.slice(0, 2000), link: link || linkFor(u, links) })));
}

const addDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);

async function openTask(ctx, config, kind) {
  let { users } = await ctx.peopleFor(config.to);
  // Nobody answers a question about themselves, except the Super Admin (the same rule as leave and expenses).
  if (kind === 'approval' && ctx.event.employee) users = users.filter((u) => u.role === 'superadmin' || String(u.employee) !== ctx.event.employee);
  const passedOn = !users.length;
  if (passedOn) users = await ctx.administrators();
  const title = ctx.fill(config.title, 200);
  const days = config.dueInDays;
  const task = new Task({
    _id: new mongoose.Types.ObjectId(),
    owner: ctx.owner,
    kind,
    title,
    details: ctx.fill(config.details),
    assignees: users.map((u) => u._id),
    dueDate: days === undefined || days === null || days === '' ? '' : addDays(todayKey(), Number(days)),
    employee: ctx.event.employee || null,
    links: linksOf(ctx.trigger, ctx.event.record),
    automationName: ctx.run.automationName,
    run: ctx.run._id,
  });
  const begin = async () => {
    await task.save();
    await tell(ctx.owner, users, { title: kind === 'approval' ? `Your answer is needed: ${title}` : `New task: ${title}`, message: task.details, link: '/tasks' });
  };
  const message = `“${title}” for ${names(users)}${passedOn ? ', because nobody else could be found' : ''}`;
  return { task, begin, message };
}

const PEOPLE = { key: 'to', type: 'people', required: true };

const actions = [
  {
    key: 'notify',
    label: 'Send a notification',
    hint: 'Shows behind the bell in the ERP',
    fields: [
      { ...PEOPLE, label: 'Send to' },
      { key: 'title', label: 'Title', type: 'text', required: true, max: 120 },
      { key: 'message', label: 'Message', type: 'textarea', max: 1000 },
      BY_EMAIL,
    ],
    async run(ctx, config) {
      const { users: all, missing } = await ctx.peopleFor(config.to);
      // Nobody needs to hear what they just did themselves, unless they were chosen on purpose.
      const actor = ctx.event.actor;
      const users = config.to.includes('actor') || config.to.includes(`user:${actor}`) ? all : all.filter((u) => String(u._id) !== actor);
      if (!users.length && all.length) return { status: 'skipped', message: 'Only for whoever did it, so nothing was sent' };
      if (!users.length) return { status: 'skipped', message: `Nobody to send it to${missing.length ? `. The ERP could not find ${missing.join(' or ')}` : ''}` };
      const [title, message] = [ctx.fill(config.title, 200), ctx.fill(config.message)];
      // By email first: when the server stops in between, a second message behind the bell does less harm than a second email.
      const mailed = config.email ? await emailTeam(ctx, users.map((u) => ({ user: u, title, message }))) : '';
      await tell(ctx.owner, users, { title, message, links: linksOf(ctx.trigger, ctx.event.record) });
      return { status: 'done', message: `Sent to ${names(users)}${mailed}` };
    },
  },
  {
    key: 'day',
    label: 'Send everybody their own day',
    hint: 'What waits for each of them today. Nothing when there is nothing',
    schedule: true,
    fields: [{ ...PEOPLE, label: 'Send to' }, BY_EMAIL],
    async run(ctx, config) {
      const { users } = await ctx.peopleFor(config.to);
      const days = [];
      for (const user of users) {
        const lines = await dayOf(user, ctx.owner);
        if (lines.length) days.push({ user, title: `Your day: ${lines[0].short}${lines.length > 1 ? ' and more' : ''}`, message: lines.map((l) => l.text).join('\n') });
      }
      if (!days.length) return { status: 'skipped', message: 'Nothing waits for anybody today' };
      const mailed = config.email ? await emailTeam(ctx, days) : '';
      for (const { user, ...what } of days) await tell(ctx.owner, [user], { ...what, link: isPortalRole(user.role) ? '/portal?tab=overview' : '/dashboard/approvals' });
      return { status: 'done', message: `Sent to ${names(days.map((d) => d.user))}${mailed}` };
    },
  },
  contactStep,
  {
    key: 'task',
    label: 'Create a task',
    hint: 'Appears under My tasks',
    fields: [
      { ...PEOPLE, label: 'Who should do it', hint: 'With more than one person, whoever finishes it first closes it for all' },
      { key: 'title', label: 'Task', type: 'text', required: true, max: 120 },
      { key: 'details', label: 'Details', type: 'textarea', max: 1000 },
      { key: 'dueInDays', label: 'Due after how many days', type: 'number', min: 0, max: 365 },
      { key: 'wait', label: 'Wait until it is done before the next step', type: 'boolean' },
    ],
    async run(ctx, config) {
      const { task, begin, message } = await openTask(ctx, config, 'task');
      if (config.wait) return { status: 'wait', message: `Waiting for ${message}`, waitingTask: task._id, begin };
      await begin();
      return { status: 'done', message };
    },
  },
  {
    key: 'approval',
    label: 'Ask for approval',
    hint: 'The next steps only run after a yes',
    fields: [
      { ...PEOPLE, label: 'Who decides', hint: 'The first answer counts' },
      { key: 'title', label: 'What needs a yes or no', type: 'text', required: true, max: 120 },
      { key: 'details', label: 'Details', type: 'textarea', max: 1000 },
      { key: 'dueInDays', label: 'Due after how many days', type: 'number', min: 0, max: 365 },
      { key: 'tellOnNo', label: 'If the answer is no, tell', type: 'people' },
    ],
    async run(ctx, config) {
      const { task, begin, message } = await openTask(ctx, config, 'approval');
      return { status: 'wait', message: `Waiting for an answer on ${message}`, waitingTask: task._id, begin };
    },
  },
  {
    key: 'wait',
    label: 'Wait',
    hint: 'Pauses before the next step',
    fields: [
      { key: 'amount', label: 'How long', type: 'number', required: true, min: 1, max: 365 },
      { key: 'unit', label: 'Unit', type: 'choice', required: true, options: [{ value: 'days', label: 'Days' }, { value: 'hours', label: 'Hours' }] },
    ],
    async run(ctx, { amount, unit }) {
      const one = Number(amount) === 1;
      return { status: 'wait', message: `Waiting ${amount} ${one ? unit.slice(0, -1) : unit}`, resumeAt: new Date(Date.now() + Number(amount) * (unit === 'hours' ? 3600000 : 86400000)) };
    },
  },
  {
    key: 'check',
    label: 'Continue only if',
    hint: 'Stops here when it is not true',
    fields: [{ key: 'condition', label: 'Continue only if', type: 'condition', required: true }],
    async run(ctx, { condition }) {
      const field = ctx.fields.find((f) => f.key === condition.field);
      return check(condition, ctx.fields, ctx.values) ? { status: 'done', message: `${field.label} matches` } : { status: 'stop', message: `${field?.label || 'The value'} does not match, so it stopped here` };
    },
  },
];

const all = new Map([...actions, ...catalog.actions.values()].map((a) => [a.key, a]));

module.exports = { actions: all, tell, addDays };
