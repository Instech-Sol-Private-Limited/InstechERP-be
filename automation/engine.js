// Runs automations. A run is stored after every step, so waiting for days or restarting the server is safe.
const { AsyncLocalStorage } = require('async_hooks');
const Automation = require('../models/Automation');
const AutomationRun = require('../models/AutomationRun');
const Task = require('../models/Task');
const User = require('../models/User');
const { onEvent } = require('../utils/events');
const { localClock, todayKey } = require('../utils/calendar');
const { FULL_ACCESS_ROLES } = require('../utils/roles');
const catalog = require('./catalog');
const { actions, tell, addDays } = require('./actions');
const { cleanEvent, contextFor, inCompany } = require('./context');
const { checkAll } = require('./conditions');

const MAX_DEPTH = 5; // an automation that keeps starting others is stopped here
const CATCH_UP_DAYS = 7; // how far back to look after the server was off
const STUCK_MS = 10 * 60 * 1000;
const chain = new AsyncLocalStorage(); // remembers which run an event came from

const claim = (filter, extra = {}) => AutomationRun.findOneAndUpdate(filter, { $set: { status: 'running', lockedAt: new Date(), resumeAt: null, waitingTask: null }, ...extra }, { new: true }).lean();
const entry = (step, action, status, message) => ({ step, action, status, message: String(message || '').slice(0, 500), at: new Date() });
const finish = (status) => ({ status, finishedAt: new Date(), lockedAt: null });

// Somebody has to know, but not ten times a day for the same automation.
async function tellFailure({ owner, automation, automationName }, reason) {
  try {
    const today = todayKey();
    const first = await Automation.updateOne({ _id: automation, failToldOn: { $ne: today } }, { $set: { failToldOn: today } }, { timestamps: false });
    if (!first.modifiedCount) return;
    const users = await User.find({ $and: [inCompany(owner), { role: { $in: FULL_ACCESS_ROLES } }] }).select('name role').lean();
    await tell(owner, users, { title: `An automation failed: ${automationName}`, message: `${reason}\nYou can try it again from its history.`, link: '/dashboard/automations?tab=history' });
  } catch (err) {
    console.error('Automations, telling about a failure:', err);
  }
}

// Does the steps that are left, until the end or until one has to wait.
async function advance(run) {
  const trigger = catalog.triggers.get(run.event.type);
  // Only while the run is still ours: somebody may have stopped it in the meantime.
  const save = async (changes, line) => {
    const { modifiedCount } = await AutomationRun.updateOne({ _id: run._id, status: 'running' }, { $set: { lockedAt: new Date(), ...changes }, ...(line && { $push: { log: line } }) });
    return modifiedCount === 1;
  };
  for (let i = run.cursor; i < run.steps.length; i += 1) {
    const step = run.steps[i];
    const action = actions.get(step.action);
    let result;
    try {
      if (!trigger || !action) throw new Error('This step is no longer available in the ERP');
      const ctx = await contextFor(run.owner, trigger, run.event);
      if (run.event.employee && !ctx.employee) result = { status: 'stop', message: 'The employee record no longer exists' };
      else result = await chain.run({ depth: run.depth + 1 }, () => action.run({ ...ctx, run, step: i }, step.config));
    } catch (err) {
      console.error(`Automation "${run.automationName}", step ${i + 1}:`, err);
      if (await save(finish('failed'), entry(i, step.action, 'failed', err.message))) await tellFailure(run, err.message);
      return;
    }
    const line = entry(i, step.action, result.status, result.message);
    if (result.status === 'stop') {
      await save(finish('stopped'), line);
      return;
    }
    if (result.status === 'wait') {
      const waiting = await save({ status: 'waiting', cursor: i + 1, resumeAt: result.resumeAt || null, waitingTask: result.waitingTask || null, lockedAt: null }, line);
      if (waiting && result.begin) {
        try {
          await result.begin();
        } catch (err) {
          console.error(`Automation "${run.automationName}", step ${i + 1}:`, err);
          await AutomationRun.updateOne({ _id: run._id, status: 'waiting' }, { $set: finish('failed'), $push: { log: entry(i, step.action, 'failed', err.message) } });
          await tellFailure(run, err.message);
        }
      }
      return;
    }
    if (!(await save({ cursor: i + 1 }, line))) return;
  }
  await save(finish('done'));
}

async function startRun(automation, trigger, event, { depth = 0, dedupeKey } = {}) {
  if (automation.conditions.length) {
    const ctx = await contextFor(automation.owner, trigger, event);
    if (!checkAll(automation.conditions, automation.match, ctx.fields, ctx.values)) return;
  }
  let run;
  try {
    run = await AutomationRun.create({ owner: automation.owner, automation: automation._id, automationName: automation.name, event, steps: automation.steps, depth, ...(dedupeKey && { dedupeKey }) });
  } catch (err) {
    if (err.code === 11000) return; // already ran for this day
    throw err;
  }
  await Automation.updateOne({ _id: automation._id }, { $inc: { runCount: 1 }, $set: { lastRunAt: new Date() } }, { timestamps: false });
  const claimed = await claim({ _id: run._id, status: 'queued' });
  if (claimed) await advance(claimed);
}

async function handleEvent(raw) {
  const trigger = catalog.triggers.get(raw.type);
  if (!trigger || trigger.kind !== 'event' || !raw.owner) return;
  const depth = chain.getStore()?.depth || 0;
  const automations = await Automation.find({ owner: raw.owner, enabled: true, 'trigger.key': raw.type }).lean();
  if (!automations.length) return;
  if (depth >= MAX_DEPTH) return console.warn(`Automations for ${raw.type} not started: they keep starting each other.`);
  const event = cleanEvent(trigger, raw);
  await Promise.all(automations.map((a) => startRun(a, trigger, event, { depth }).catch((err) => console.error(`Automation "${a.name}":`, err))));
}

// ─── Dates and schedules ─────────────────────────────────────────────────────
const companyNow = () => {
  const clock = localClock().toISOString();
  return { day: clock.slice(0, 10), time: clock.slice(11, 16) };
};
// The last day an automation with this time of day has nothing left to do for.
const settledDay = (config, now = companyNow()) => (now.time >= (config?.time || '09:00') ? now.day : addDays(now.day, -1));

const targetDay = ({ when, days }, day) => (when === 'before' ? addDays(day, days) : when === 'after' ? addDays(day, -days) : day);

function runsOn({ every, weekday, monthDay }, day) {
  const date = new Date(`${day}T00:00:00Z`);
  const dow = date.getUTCDay();
  if (every === 'weekday') return dow >= 1 && dow <= 5;
  if (every === 'week') return dow === weekday;
  // The 31st means the last day in shorter months.
  if (every === 'month') return date.getUTCDate() === Math.min(monthDay, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate());
  return true;
}

async function runDates(automation, trigger, now) {
  const { config } = automation.trigger;
  const until = settledDay(config, now);
  if (automation.lastDay >= until) return;
  const from = automation.lastDay && automation.lastDay >= addDays(until, -CATCH_UP_DAYS) ? addDays(automation.lastDay, 1) : addDays(until, automation.lastDay ? 1 - CATCH_UP_DAYS : 0);
  const days = [];
  for (let day = from; day <= until; day = addDays(day, 1)) days.push(day);

  if (trigger.kind === 'schedule') {
    // After a break, a reminder is worth sending once, not once for every day that was missed.
    const day = days.filter((d) => runsOn(config, d)).pop();
    if (day) await startRun(automation, trigger, { type: trigger.key, actor: null, employee: null, record: null, data: {}, people: {} }, { dedupeKey: `${automation._id}:${day}` });
  } else {
    for (const day of days) {
      const target = targetDay(config, day);
      for (const found of await trigger.find({ owner: automation.owner, day: target })) {
        const event = cleanEvent(trigger, { ...found, record: found.record });
        await startRun(automation, trigger, event, { dedupeKey: `${automation._id}:${event.record?.id || event.employee}:${target}:${config.when}${config.days}` });
      }
    }
  }
  // Only now, so that a crash halfway is made up for. Runs that did start are not repeated (dedupeKey).
  await Automation.updateOne({ _id: automation._id, lastDay: automation.lastDay }, { $set: { lastDay: until } }, { timestamps: false });
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const timed = [...catalog.triggers.values()].filter((t) => t.kind !== 'event').map((t) => t.key);
    const now = companyNow();
    for (const automation of await Automation.find({ enabled: true, 'trigger.key': { $in: timed } }).lean()) {
      await runDates(automation, catalog.triggers.get(automation.trigger.key), now).catch((err) => console.error(`Automation "${automation.name}":`, err));
    }
    // Waits that are over.
    for (let run; (run = await claim({ status: 'waiting', resumeAt: { $ne: null, $lte: new Date() } })); ) await advance(run);
    // Runs cut off by a restart. A step that keeps bringing the server down is not tried forever.
    const stuck = { $or: [{ status: 'running', lockedAt: { $lt: new Date(Date.now() - STUCK_MS) } }, { status: 'queued', createdAt: { $lt: new Date(Date.now() - STUCK_MS) } }] };
    for (let run; (run = await AutomationRun.findOneAndUpdate({ ...stuck, attempts: { $gte: 3 } }, { $set: finish('failed') }).lean()); ) await tellFailure(run, 'The server stopped three times while it was working on this.');
    for (let run; (run = await claim(stuck, { $inc: { attempts: 1 } })); ) await advance(run);
  } catch (err) {
    console.error('Automations:', err);
  } finally {
    ticking = false;
  }
}

// ─── Answers to tasks ────────────────────────────────────────────────────────
// Carries on with the run that was waiting for this task, if there is one.
async function taskClosed(task, user) {
  if (!task.run) return;
  const waiting = { _id: task.run, status: 'waiting', waitingTask: task._id };
  const run = await AutomationRun.findOne(waiting).lean();
  if (!run) return;
  const at = run.cursor - 1;
  const step = run.steps[at];
  const said = `${{ done: 'Done', approved: 'Approved', rejected: 'Rejected' }[task.status]} by ${user.name}${task.comment ? `: ${task.comment}` : ''}`;
  const push = { $push: { log: entry(at, step.action, task.status, said) } };
  if (task.status !== 'rejected') {
    const claimed = await claim(waiting, push);
    if (claimed) await advance(claimed);
    return;
  }
  const { modifiedCount } = await AutomationRun.updateOne(waiting, { $set: { ...finish('stopped'), waitingTask: null }, ...push });
  const trigger = catalog.triggers.get(run.event.type);
  if (!modifiedCount || !step.config.tellOnNo?.length || !trigger) return;
  const { users } = await (await contextFor(run.owner, trigger, run.event)).peopleFor(step.config.tellOnNo);
  await tell(run.owner, users, { title: `Not approved: ${task.title}`, message: said });
}

// Goes on with the step that failed. What was done before it is not done again.
async function retryRun(filter, message) {
  const run = await AutomationRun.findOne({ ...filter, status: 'failed' }).lean();
  if (!run) return false;
  const again = await claim({ _id: run._id, status: 'failed' }, { $set: { status: 'running', lockedAt: new Date(), resumeAt: null, waitingTask: null, finishedAt: null, attempts: 0 }, $pull: { mailed: run.cursor }, $push: { log: entry(-1, 'retry', 'done', message) } });
  if (!again) return false;
  await advance(again);
  return true;
}

async function stopRuns(filter, message) {
  const ids = await AutomationRun.find({ ...filter, status: { $in: ['queued', 'running', 'waiting'] } }).distinct('_id');
  await AutomationRun.updateMany({ _id: { $in: ids }, status: { $in: ['queued', 'running', 'waiting'] } }, { $set: { ...finish('stopped'), waitingTask: null, resumeAt: null }, $push: { log: entry(-1, 'stop', 'stopped', message) } });
  await Task.updateMany({ run: { $in: ids }, status: 'open' }, { $set: { status: 'cancelled', closedAt: new Date() } });
  return ids.length;
}

function start() {
  onEvent((event) => handleEvent(event).catch((err) => console.error(`Automations for ${event.type}:`, err)));
  tick();
  setInterval(tick, 60 * 1000).unref();
}

module.exports = { start, tick, retryRun, taskClosed, stopRuns, settledDay, runsOn };
