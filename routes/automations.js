// The Super Admin and the Operations Manager build automations here. The work is done in automation/.
const express = require('express');
const Automation = require('../models/Automation');
const AutomationRun = require('../models/AutomationRun');
const Employee = require('../models/Employee');
const User = require('../models/User');
const catalog = require('../automation/catalog');
const { FLOWS, GROUPS, installFlows } = require('../automation/flows');
const { actions } = require('../automation/actions');
const { OPERATORS, NO_VALUE } = require('../automation/conditions');
const { cleanEvent, contextFor, inCompany } = require('../automation/context');
const { mailAbout, senderFor } = require('../automation/email');
const { retryRun, settledDay, stopRuns } = require('../automation/engine');
const { validate, optionsOf } = require('../automation/validate');
const { protect, restrictTo } = require('../middleware/auth');
const { ROLES } = require('../utils/roles');
const { todayKey } = require('../utils/calendar');

const router = express.Router();
router.use(protect, restrictTo('superadmin'));

const fail = (status, message) => Object.assign(new Error(message), { status });

// What the builder can offer.
router.get('/catalog', async (req, res, next) => {
  try {
    const owner = req.companyOwnerId;
    const [users, employees, departments, designations] = await Promise.all([
      User.find(inCompany(owner)).select('name role').sort('name').lean(),
      Employee.find({ owner, status: 'active' }).select('employeeName').sort('employeeName').lean(),
      Employee.distinct('department', { owner, status: 'active' }),
      Employee.distinct('designation', { owner, status: 'active' }),
    ]);
    const known = { 'employee.department': departments.filter(Boolean), 'employee.designation': designations.filter(Boolean) };
    res.json({
      success: true,
      data: {
        triggers: [...catalog.triggers.values()].map((t) => ({ key: t.key, kind: t.kind, afterOnly: !!t.afterOnly, mailAbout: mailAbout(t), group: t.group, label: t.label, about: t.about, fields: catalog.fieldsOf(t).map((f) => (known[f.key] ? { ...f, suggestions: known[f.key] } : f)), people: catalog.peopleOf(t) })),
        actions: await Promise.all([...actions.values()].map(async ({ key, label, hint, fields, schedule = false, contact = false }) => ({ key, label, hint, schedule, contact, fields: await Promise.all(fields.map(async (f) => (f.options ? { ...f, options: await optionsOf(f, owner) } : f))) }))),
        flows: GROUPS.map(([name, about, rows]) => ({ name, about, rows: rows.map(([key, from, to]) => ({ key, from, to, description: catalog.templates.find((t) => t.key === key).description })) })),
        templates: catalog.templates.filter((t) => catalog.triggers.has(t.trigger.key)),
        sender: !!(await senderFor(owner)),
        operators: OPERATORS,
        noValue: NO_VALUE,
        roles: ROLES,
        users,
        employees,
      },
    });
  } catch (err) { next(err); }
});

router.get('/runs', async (req, res, next) => {
  try {
    const filter = { owner: req.companyOwnerId };
    if (typeof req.query.automation === 'string') filter.automation = req.query.automation;
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    const runs = await AutomationRun.find(filter).select('automation automationName event steps status resumeAt log createdAt finishedAt').sort('-createdAt').limit(100).lean();
    const people = await Employee.find({ _id: { $in: runs.map((r) => r.event.employee).filter(Boolean) }, owner: req.companyOwnerId }).select('employeeName').lean();
    const nameOf = Object.fromEntries(people.map((p) => [String(p._id), p.employeeName]));
    res.json({ success: true, data: runs.map(({ event, steps, ...r }) => ({ ...r, stepCount: steps.length, about: event.record?.label || nameOf[event.employee] || '', trigger: catalog.triggers.get(event.type)?.label || '' })) });
  } catch (err) { next(err); }
});

router.post('/runs/:id/stop', async (req, res, next) => {
  try {
    if (!(await stopRuns({ _id: req.params.id, owner: req.companyOwnerId }, `Stopped by ${req.user.name}`))) throw fail(409, 'This run has already finished.');
    res.json({ success: true, message: 'Stopped.' });
  } catch (err) { next(err); }
});

router.post('/runs/:id/retry', async (req, res, next) => {
  try {
    if (!(await retryRun({ _id: req.params.id, owner: req.companyOwnerId }, `Tried again by ${req.user.name}`))) throw fail(409, 'This run has not failed. Refresh and look again.');
    const { status, log } = await AutomationRun.findById(req.params.id).select('status log').lean();
    if (status === 'failed') throw fail(409, `It failed again. ${log[log.length - 1].message}`);
    res.json({ success: true, message: 'Done.' });
  } catch (err) { next(err); }
});

// Those that came with the ERP are there already.
const readyMade = (key) => catalog.templates.find((t) => t.key === key && !FLOWS.some((f) => f.key === key));
// Turns a ready-made one on as it is. It can be changed afterwards.
router.post('/templates/:key', async (req, res, next) => {
  try {
    const template = readyMade(req.params.key);
    if (!template) throw fail(404, 'This ready-made automation was not found.');
    if (await Automation.exists({ owner: req.companyOwnerId, template: template.key })) throw fail(409, 'You have this one already. It is under Your automations.');
    const automation = new Automation({ ...(await validate({ ...template, trigger: { config: {}, ...template.trigger } }, req.companyOwnerId)), template: template.key, owner: req.companyOwnerId, enabled: true, createdBy: req.user._id, updatedBy: req.user._id });
    startFromNow(automation);
    await automation.save();
    res.status(201).json({ success: true, data: automation });
  } catch (err) { next(err); }
});

// Shows what every step would say and who would get it. Nothing is sent or saved.
router.post('/preview', async (req, res, next) => {
  try {
    const draft = await validate({ ...req.body, name: req.body.name || 'Preview' }, req.companyOwnerId);
    const trigger = catalog.triggers.get(draft.trigger.key);
    const employee = trigger.about === 'none' ? null : req.body.employee || (await Employee.findOne({ owner: req.companyOwnerId, status: 'active' }).sort('employeeName').select('_id').lean())?._id;
    // Example values, picked so that the conditions hold where possible.
    const wanted = Object.fromEntries(draft.conditions.filter((c) => c.op === 'is').map((c) => [c.field, c.value]));
    const example = { choice: (f) => f.options[0].value, number: () => 3, date: () => todayKey(), text: (f) => f.label };
    const data = Object.fromEntries(trigger.fields.map((f) => [f.key, wanted[f.key] ?? example[f.type || 'text'](f)]));
    const event = cleanEvent(trigger, { actor: req.user._id, employee, record: { label: trigger.recordLabel || trigger.label }, data });
    const ctx = await contextFor(req.companyOwnerId, trigger, event);
    const steps = [];
    for (const { action, config } of draft.steps) {
      const lines = {};
      let to = null;
      for (const f of actions.get(action).fields) {
        if (f.type === 'people' && f.required) {
          const { users, missing } = await ctx.peopleFor(config[f.key]);
          // People who only become known with a real project or request.
          const later = config[f.key].filter((who) => who.startsWith('person:')).map((who) => trigger.people.find((p) => `person:${p.key}` === who)?.label);
          to = { names: [...users.map((u) => u.name), ...later], missing };
        } else if (['text', 'textarea'].includes(f.type) && config[f.key]) lines[f.key] = ctx.fill(config[f.key]);
      }
      steps.push({ action, to, ...lines });
    }
    res.json({ success: true, data: { employee: ctx.employee?.employeeName || null, steps } });
  } catch (err) { next(err); }
});

router.get('/', async (req, res, next) => {
  try {
    await installFlows(req.companyOwnerId);
    const [rows, waiting] = await Promise.all([
      Automation.find({ owner: req.companyOwnerId }).sort('name').lean(),
      AutomationRun.aggregate([{ $match: { owner: req.companyOwnerId, status: 'waiting' } }, { $group: { _id: '$automation', count: { $sum: 1 } } }]),
    ]);
    const waitingFor = Object.fromEntries(waiting.map((w) => [String(w._id), w.count]));
    res.json({ success: true, data: rows.map((a) => ({ ...a, waiting: waitingFor[a._id] || 0 })) });
  } catch (err) { next(err); }
});

const find = async (req) => {
  const automation = await Automation.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!automation) throw fail(404, 'Automation not found.');
  return automation;
};
// Turning one on, or giving it another date or schedule, starts from now and never makes up for the past.
const startFromNow = (automation) => {
  automation.lastDay = settledDay(automation.trigger.config);
};

router.get('/:id', async (req, res, next) => {
  try {
    res.json({ success: true, data: await find(req) });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const automation = new Automation({ ...(await validate(req.body, req.companyOwnerId)), template: readyMade(req.body.template)?.key || '', owner: req.companyOwnerId, enabled: req.body.enabled === true, createdBy: req.user._id, updatedBy: req.user._id });
    startFromNow(automation);
    await automation.save();
    res.status(201).json({ success: true, data: automation });
  } catch (err) { next(err); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const automation = await find(req);
    const clean = await validate(req.body, req.companyOwnerId);
    const before = JSON.stringify([automation.trigger.key, automation.trigger.config, automation.enabled]);
    automation.set({ ...clean, enabled: req.body.enabled === true, updatedBy: req.user._id });
    if (JSON.stringify([automation.trigger.key, automation.trigger.config, automation.enabled]) !== before) startFromNow(automation);
    await automation.save();
    res.json({ success: true, data: automation });
  } catch (err) { next(err); }
});

router.patch('/:id/enabled', async (req, res, next) => {
  try {
    const automation = await find(req);
    const enabled = req.body.enabled === true;
    if (enabled) await validate(automation.toObject(), req.companyOwnerId); // people may have left since
    if (enabled && !automation.enabled) startFromNow(automation);
    automation.enabled = enabled;
    automation.updatedBy = req.user._id;
    await automation.save();
    res.json({ success: true, data: automation });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const automation = await find(req);
    if (automation.flow) throw fail(409, 'This one came with the ERP. Turn it off instead.');
    await automation.deleteOne();
    await stopRuns({ automation: automation._id, owner: req.companyOwnerId }, 'The automation was deleted');
    res.json({ success: true, message: 'Automation deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
