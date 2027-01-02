// People joining and leaving: their steps, probation, and the company property they hold.
const express = require('express');
const Employee = require('../models/Employee');
const EmployeeAsset = require('../models/EmployeeAsset');
const Journey = require('../models/Journey');
const JourneyTemplate = require('../models/JourneyTemplate');
const Settlement = require('../models/Settlement');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { fail, hrOnly, pick, route, runsHr, same } = require('../utils/hr/access');
const { DEFAULT_STEPS, KINDS } = require('../utils/hr/journeySteps');
const { canTick, closeIfDone, describe, ownsStep, startJourney, stepsOf } = require('../utils/hr/journeys');
const { handOver, openWork } = require('../utils/hr/openWork');
const { tickSeen } = require('../utils/hr/selfTicking');
const { openLogin } = require('../utils/hr/logins');
const { addDays, isDateKey, todayKey } = require('../utils/calendar');
const { emitEvent } = require('../utils/events');
const { employeeEvent } = require('../utils/recordEvents');
const { equipmentOf, giveOut, takeBack } = require('../utils/operations/equipment');
const { accessOf } = require('../utils/operations/subscriptions');
const { hasFullAccess } = require('../utils/roles');

const router = express.Router();
router.use(protect);

const PERSON = 'employeeName designation department manager dateOfJoining probationEndsOn confirmedOn status';
const withPerson = (query) => query.populate({ path: 'employee', select: PERSON, populate: { path: 'manager', select: 'name' } }).populate('steps.doneBy exit.interview.by', 'name');

// ── Steps for whoever is signed in ──────────────────────────────────────────
router.get('/mine', route(async (req) => {
  await tickSeen(req.companyOwnerId);
  const journeys = await withPerson(Journey.find({ owner: req.companyOwnerId, status: 'active' })).lean();
  return journeys
    .filter((j) => j.employee)
    .map((j) => ({ _id: j._id, kind: j.kind, handsOver: j.kind === 'offboarding' && same(j.employee.manager, req.user), date: j.date, employee: { _id: j.employee._id, employeeName: j.employee.employeeName, designation: j.employee.designation }, steps: j.steps.filter((s) => ownsStep(req.user, s, j.employee)) }))
    .filter((j) => j.steps.length || j.handsOver);
}));

router.patch('/:id/steps/:step', route(async (req) => {
  const journey = await Journey.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  const step = journey?.steps.id(req.params.step);
  const employee = journey && (await Employee.findById(journey.employee).select('employeeName manager').lean());
  if (!step || !employee || !(runsHr(req.user) || ownsStep(req.user, step, employee))) throw fail(404, 'Step not found.');
  if (journey.status !== 'active') throw fail(409, 'This list is closed.');

  const changes = {};
  if (req.body.done !== undefined && !!req.body.done !== !!step.doneAt) {
    if (!canTick(req.user, step, employee)) throw fail(403, `Only ${step.assignee === 'accounts' ? 'Accounts' : 'the Operations Manager'} can answer for this step.`);
    Object.assign(changes, req.body.done ? { 'steps.$.doneAt': new Date(), 'steps.$.doneBy': req.user._id, 'steps.$.bySystem': false } : { 'steps.$.doneAt': null, 'steps.$.doneBy': null, 'steps.$.bySystem': false, 'steps.$.byHand': true });
  }
  if (req.body.note !== undefined) changes['steps.$.note'] = String(req.body.note).trim().slice(0, 500);
  if (runsHr(req.user)) {
    if (req.body.due !== undefined) {
      if (!isDateKey(req.body.due)) throw fail(400, 'Choose a date.');
      changes['steps.$.due'] = req.body.due;
    }
    const { title, assignee } = req.body;
    if (title !== undefined && String(title).trim()) changes['steps.$.title'] = String(title).trim().slice(0, 200);
    if (assignee !== undefined && assignee !== step.assignee && !canTick(req.user, step, employee)) throw fail(403, 'Only Accounts or the Operations Manager can hand over their own step.');
    if (assignee !== undefined) changes['steps.$.assignee'] = assignee;
  }
  // Only this step is written, so two people ticking at the same time both count.
  const updated = await Journey.findOneAndUpdate({ _id: journey._id, status: 'active', 'steps._id': step._id }, { $set: changes }, { new: true, runValidators: true });
  if (!updated) throw fail(409, 'This list has just changed. Refresh and look again.');
  if (changes['steps.$.doneAt']) {
    emitEvent('hr.step.completed', { ...describe(updated, employee, { list: updated.kind, step: step.title }), actor: req.user._id });
    await closeIfDone(updated, req.user);
  }
  return null;
}));

// ── What a leaver still has to hand over ───────────────────────────────────
// Their manager decides who gets it. The people with full access can too, and HR for somebody without a manager.
// Otherwise HR only sees how much is still open.
const findLeaver = async (req) => {
  const journey = await Journey.findOne({ _id: req.params.id, owner: req.companyOwnerId, kind: 'offboarding' }).select('employee status').lean();
  const employee = journey && (await Employee.findById(journey.employee).select('employeeName manager').lean());
  if (!employee || !(runsHr(req.user) || same(employee.manager, req.user))) throw fail(404, 'List not found.');
  return { employee, status: journey.status, decides: !employee.manager || same(employee.manager, req.user) || hasFullAccess(req.user) };
};
router.get('/:id/work', route(async (req) => {
  const { employee, decides } = await findLeaver(req);
  const { kinds } = await openWork(req.companyOwnerId, employee);
  return { decides, kinds: decides ? kinds.map((k) => ({ ...k, count: k.rows.length })) : kinds.map(({ key, label, rows }) => ({ key, label, count: rows.length })) };
}));
router.post('/:id/work', route(async (req) => {
  const { employee, status, decides } = await findLeaver(req);
  if (!decides) throw fail(403, 'Their manager decides who gets the work.');
  if (status === 'cancelled') throw fail(409, 'They are staying, so their work stays with them.');
  return handOver({ owner: req.companyOwnerId, employee, to: req.body, user: req.user });
}));

// ── HR ──────────────────────────────────────────────────────────────────────
router.use(hrOnly);

router.get('/', route(async (req) => {
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : 'onboarding';
  await tickSeen(req.companyOwnerId);
  const journeys = await withPerson(Journey.find({ owner: req.companyOwnerId, kind })).sort('-date').limit(300).lean();
  const assets = await EmployeeAsset.find({ owner: req.companyOwnerId, employee: { $in: journeys.map((j) => j.employee?._id).filter(Boolean) } }).sort('givenOn').lean();
  const settlements = kind === 'offboarding' ? await Settlement.find({ owner: req.companyOwnerId, journey: { $in: journeys.map((j) => j._id) } }).select('journey status net paidOn').lean() : [];
  const access = kind === 'offboarding' ? await accessOf(req.companyOwnerId, journeys.map((j) => j.employee?._id).filter(Boolean)) : () => [];
  return journeys.filter((j) => j.employee).map((j) => ({
    ...j,
    access: access(j.employee._id),
    settlement: settlements.find((s) => String(s.journey) === String(j._id)) || null,
    assets: assets.filter((a) => String(a.employee) === String(j.employee._id)),
    steps: j.steps.map((s) => ({ ...s, canTick: canTick(req.user, s, j.employee) })),
  }));
}));

router.get('/steps/:kind', route(async (req) => {
  if (!KINDS.includes(req.params.kind)) throw fail(404, 'List not found.');
  return stepsOf(req.companyOwnerId, req.params.kind);
}));

// Changes the list new people start with. `steps: null` goes back to the standard one.
router.put('/steps/:kind', route(async (req) => {
  const { kind } = req.params;
  if (!KINDS.includes(kind)) throw fail(404, 'List not found.');
  if (req.body.steps === null) {
    await JourneyTemplate.deleteOne({ owner: req.companyOwnerId, kind });
    return DEFAULT_STEPS[kind];
  }
  if (!Array.isArray(req.body.steps) || !req.body.steps.length || req.body.steps.length > 100) throw fail(400, 'Keep between 1 and 100 steps.');
  const template = (await JourneyTemplate.findOne({ owner: req.companyOwnerId, kind })) || new JourneyTemplate({ owner: req.companyOwnerId, kind });
  template.steps = req.body.steps.map((s) => pick(s, ['title', 'assignee', 'day'])).sort((a, b) => a.day - b.day);
  await template.save();
  return template.steps;
}));

const EXIT_FIELDS = ['reason', 'noticeDate', 'details', 'rehire'];
const readExit = (body) => {
  const exit = pick(body, EXIT_FIELDS);
  if (exit.reason !== undefined && !Journey.EXIT_REASONS.includes(exit.reason)) throw fail(400, 'Choose why they are leaving.');
  if (exit.noticeDate && !isDateKey(exit.noticeDate)) throw fail(400, 'Choose the date notice was given.');
  return exit;
};

router.post('/', route(async (req) => {
  const { kind, date } = req.body;
  if (!KINDS.includes(kind)) throw fail(400, 'Choose joining or leaving.');
  if (!isDateKey(date)) throw fail(400, kind === 'onboarding' ? 'Choose the joining date.' : 'Choose the last working day.');
  const employee = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId, status: 'active' }).lean();
  if (!employee) throw fail(404, 'Choose an active employee.');
  const exit = kind === 'offboarding' ? readExit({ reason: '', ...req.body }) : undefined;
  const journey = await startJourney({ owner: req.companyOwnerId, user: req.user, kind, employee, date, exit });
  if (kind === 'onboarding' && !employee.dateOfJoining) await Employee.updateOne({ _id: employee._id }, { dateOfJoining: new Date(date) });
  // Someone who has no login yet gets one, with its one-time password in the answer.
  const login = kind === 'onboarding' ? await openLogin({ employee: { ...employee, dateOfJoining: employee.dateOfJoining || new Date(date) }, actor: req.user }) : null;
  return { ...journey.toObject(), login: login?.state === 'exists' ? null : login };
}, 201));

const findActive = async (req, kind) => {
  const journey = await Journey.findOne({ _id: req.params.id, owner: req.companyOwnerId, ...(kind && { kind }) });
  if (!journey) throw fail(404, 'List not found.');
  if (journey.status !== 'active') throw fail(409, 'This list is closed.');
  return journey;
};

// A new date moves every step that is still open by the same number of days.
router.patch('/:id', route(async (req) => {
  const journey = await findActive(req);
  if (req.body.date !== undefined && req.body.date !== journey.date) {
    if (!isDateKey(req.body.date)) throw fail(400, 'Choose a date.');
    if (journey.leftAt) throw fail(409, 'They have already left.');
    const moved = Math.round((new Date(req.body.date) - new Date(journey.date)) / 86400000);
    journey.steps.forEach((s) => { if (!s.doneAt) s.due = addDays(s.due, moved); });
    journey.date = req.body.date;
    if (journey.kind === 'onboarding') await Employee.updateOne({ _id: journey.employee }, { dateOfJoining: new Date(req.body.date) });
  }
  if (journey.kind === 'offboarding') Object.entries(readExit(req.body)).forEach(([k, v]) => journey.set(`exit.${k}`, v));
  await journey.save();
  return null;
}));

router.post('/:id/steps', route(async (req) => {
  const journey = await findActive(req);
  if (!isDateKey(req.body.due)) throw fail(400, 'Choose when it is due.');
  journey.steps.push(pick(req.body, ['title', 'assignee', 'due']));
  await journey.save();
  return null;
}, 201));

router.delete('/:id/steps/:step', route(async (req) => {
  const journey = await findActive(req);
  const step = journey.steps.id(req.params.step);
  if (!step) throw fail(404, 'Step not found.');
  if (journey.steps.length === 1) throw fail(409, 'A list needs at least one step.');
  if (!canTick(req.user, step, await Employee.findById(journey.employee).select('manager').lean())) throw fail(403, 'Only Accounts or the Operations Manager can remove their own step.');
  step.deleteOne();
  await journey.save();
  await closeIfDone(journey, req.user);
  return null;
}));

router.put('/:id/exit-interview', route(async (req) => {
  const journey = await Journey.findOne({ _id: req.params.id, owner: req.companyOwnerId, kind: 'offboarding' });
  if (!journey) throw fail(404, 'List not found.');
  Object.entries({ ...pick(req.body, ['mainReason', 'liked', 'improve', 'wouldReturn']), at: new Date(), by: req.user._id }).forEach(([k, v]) => journey.set(`exit.interview.${k}`, v));
  await journey.save();
  return null;
}));

// The last working day is over: the employee record is closed and their logins stop working.
router.post('/:id/left', route(async (req) => {
  const journey = await findActive(req, 'offboarding');
  if (journey.leftAt) throw fail(409, 'They are already marked as left.');
  if (journey.date > todayKey()) throw fail(409, 'Their last working day has not come yet. Change the date if they left earlier.');
  const employee = await Employee.findOne({ _id: journey.employee, owner: req.companyOwnerId });
  if (!employee) throw fail(404, 'Employee not found.');
  const logins = await User.find({ employee: employee._id }).select('role').lean();
  if (logins.some((l) => String(l._id) === String(req.user._id))) throw fail(409, 'Someone else has to do this for you.');
  if (logins.some((l) => l.role === 'superadmin')) throw fail(409, 'The Super Admin account cannot be closed.');
  if (logins.some((l) => hasFullAccess(l)) && req.user.role !== 'superadmin') throw fail(403, 'Only the Super Admin can close this account.');
  const team = await Employee.countDocuments({ manager: { $in: logins.map((l) => l._id) }, status: 'active' });
  if (team) throw fail(409, `They still manage ${team} ${team === 1 ? 'person' : 'people'}. Give them another manager first.`);

  const previousStatus = employee.status;
  employee.set({ status: journey.exit.reason === 'terminated' ? 'terminated' : 'inactive', lastWorkingDay: new Date(journey.date), exitReason: journey.exit.reason || '' });
  await employee.save();
  await User.updateMany({ employee: employee._id }, { status: 'disabled' });
  journey.leftAt = new Date();
  await journey.save();
  if (previousStatus !== employee.status) employeeEvent('people.employee_status_changed', employee, { owner: req.companyOwnerId, actor: req.user._id, data: { status: employee.status, previousStatus } });
  await closeIfDone(journey, req.user);
  return null;
}));

router.post('/:id/cancel', route(async (req) => {
  const journey = await findActive(req);
  if (journey.leftAt) throw fail(409, 'They have already left.');
  journey.set({ status: 'cancelled', finishedAt: new Date() });
  await journey.save();
  return null;
}));

// ── Probation ───────────────────────────────────────────────────────────────
router.get('/probation', route(async (req) =>
  Employee.find({ owner: req.companyOwnerId, status: 'active', probationEndsOn: { $ne: null }, confirmedOn: null }).select(PERSON).populate('manager', 'name').sort('probationEndsOn').lean()));

// Starts or moves probation (`endsOn`), or confirms the person (`confirm`).
router.put('/probation/:employee', route(async (req) => {
  const employee = await Employee.findOne({ _id: req.params.employee, owner: req.companyOwnerId, status: 'active' });
  if (!employee) throw fail(404, 'Employee not found.');
  if (req.body.confirm === true) {
    if (!employee.probationEndsOn || employee.confirmedOn) throw fail(409, 'This person is not on probation.');
    employee.confirmedOn = new Date(todayKey());
  } else {
    if (!isDateKey(req.body.endsOn)) throw fail(400, 'Choose when probation ends.');
    employee.set({ probationEndsOn: new Date(req.body.endsOn), confirmedOn: null });
  }
  await employee.save();
  if (req.body.confirm === true) employeeEvent('hr.probation.confirmed', employee, { owner: req.companyOwnerId, actor: req.user._id });
  return null;
}));

// ── Company property ────────────────────────────────────────────────────────
router.get('/assets', route(async (req) => EmployeeAsset.find({ owner: req.companyOwnerId }).populate('employee', 'employeeName department status').sort('-givenOn').lean()));

// What is free to hand out.
router.get('/spare', route(async (req) => (await equipmentOf(req.companyOwnerId)).filter((e) => e.state === 'spare').map(({ _id, name, tag }) => ({ _id, name, tag }))));

router.post('/assets', route(async (req) => {
  const { employee, equipment, name, tag, givenOn, note } = req.body;
  return giveOut(req.companyOwnerId, { employee, equipment, name, tag, givenOn, note });
}, 201));

const findAsset = async (req) => {
  const asset = await EmployeeAsset.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!asset) throw fail(404, 'Item not found.');
  return asset;
};

router.patch('/assets/:id', route(async (req) => {
  const asset = await findAsset(req);
  asset.set(pick(req.body, ['name', 'tag', 'givenOn', 'note']));
  if (req.body.returned === false) asset.returnedOn = null;
  if (req.body.returned && !asset.returnedOn) await takeBack(asset, req.user);
  else await asset.save().catch((err) => { throw err.code === 11000 ? fail(409, 'Somebody else has it now.') : err; });
  return null;
}));

router.delete('/assets/:id', route(async (req) => {
  await (await findAsset(req)).deleteOne();
  return null;
}));

module.exports = router;
