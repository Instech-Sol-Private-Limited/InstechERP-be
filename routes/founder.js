// Tools for the people who run the company: its health, the money ahead, clients and profit, goals and decisions.
// Managers only see the goals they lead.
const express = require('express');
const CompanyGoal = require('../models/CompanyGoal');
const Decision = require('../models/Decision');
const FounderSetting = require('../models/FounderSetting');
const User = require('../models/User');
const { protect, restrictTo } = require('../middleware/auth');
const { addDays, isDateKey, todayKey } = require('../utils/calendar');
const { fail, finalSay, pick, route, same } = require('../utils/hr/access');
const { cashAhead } = require('../utils/founder/cash');
const { clientsAndProjects } = require('../utils/founder/clients');
const { MEASURES, byKey, goalsOf, quarterOf } = require('../utils/founder/goals');
const { SIGNALS, health } = require('../utils/founder/health');
const { hideSetup, setupFor } = require('../utils/founder/setup');
const { weekOf } = require('../utils/founder/week');
const { tellUsers } = require('../utils/notify');
const { MANAGER_ROLES, hasFullAccess } = require('../utils/roles');

const router = express.Router();
router.use(protect, restrictTo('superadmin', ...MANAGER_ROLES));

const leads = (owner) => User.find({ $or: [{ _id: owner }, { companyOwner: owner }], role: { $in: ['superadmin', ...MANAGER_ROLES] }, status: 'active' }).select('name role').sort('name').lean();
const readNumber = (value, what) => {
  const n = Number(value);
  if (value === '' || value === null || value === undefined || !Number.isFinite(n)) throw fail(400, what);
  return n;
};

// ── Goals ───────────────────────────────────────────────────────────────────
const isQuarter = (value) => typeof value === 'string' && /^\d{4}-Q[1-4]$/.test(value);

router.get('/goals', route(async (req) => {
  const owner = req.companyOwnerId;
  const all = hasFullAccess(req.user);
  const quarter = isQuarter(req.query.quarter) ? req.query.quarter : undefined;
  const [list, people] = await Promise.all([goalsOf(owner, { quarter, lead: all ? null : req.user._id }), all ? leads(owner) : []]);
  return { ...list, thisQuarter: quarterOf(todayKey()), people, measures: all ? MEASURES : [] };
}));

const findGoal = async (req) => {
  const goal = await CompanyGoal.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!goal || !(hasFullAccess(req.user) || same(goal.lead, req.user))) throw fail(404, 'This goal no longer exists.');
  return goal;
};

async function writeGoal(req, goal) {
  const data = pick(req.body, ['title', 'why', 'quarter', 'unit', 'dropped']);
  if (data.quarter !== undefined && !isQuarter(data.quarter)) throw fail(400, 'Choose a quarter.');
  if (req.body.measure !== undefined) {
    if (req.body.measure && !byKey[req.body.measure]) throw fail(400, 'The ERP cannot count this.');
    data.measure = req.body.measure || '';
  }
  if (req.body.target !== undefined) data.target = readNumber(req.body.target, 'Enter the number to reach.');
  if (req.body.start !== undefined) data.start = req.body.start === '' || req.body.start === null ? 0 : readNumber(req.body.start, 'Enter where it starts.');
  if (byKey[data.measure ?? goal.measure]?.adds) data.start = 0;
  const before = goal.lead;
  if (req.body.lead !== undefined) {
    if (req.body.lead && !(await leads(req.companyOwnerId)).some((p) => same(p, req.body.lead))) throw fail(400, 'Choose a manager.');
    data.lead = req.body.lead || null;
  }
  goal.set(data);
  if (goal.target === goal.start) throw fail(400, 'The number to reach is the same as where it starts.');
  await goal.save();
  if (goal.lead && !same(goal.lead, before) && !same(goal.lead, req.user)) {
    await tellUsers(req.companyOwnerId, [goal.lead], { title: `You lead a company goal: ${goal.title}`, message: goal.why, link: '/founder?tab=goals' });
  }
}

router.post('/goals', finalSay, route(async (req) => {
  // A level such as the profit margin starts from where it is today.
  const measure = byKey[req.body.measure];
  const goal = new CompanyGoal({ owner: req.companyOwnerId, createdBy: req.user._id, quarter: quarterOf(todayKey()) });
  if (measure && !measure.adds) req.body.start = (await health(req.companyOwnerId)).signals.find((s) => s.key === measure.key).value ?? 0;
  await writeGoal(req, goal);
  return { _id: goal._id };
}, 201));
router.patch('/goals/:id', finalSay, route(async (req) => { await writeGoal(req, await findGoal(req)); return null; }));
router.delete('/goals/:id', finalSay, route(async (req) => { await (await findGoal(req)).deleteOne(); return null; }));

// Where it stands, from whoever leads it.
router.post('/goals/:id/notes', route(async (req) => {
  const goal = await findGoal(req);
  const text = String(req.body.text || '').trim();
  const asked = !goal.measure && req.body.value !== undefined && req.body.value !== '' && req.body.value !== null;
  if (!text && !asked) throw fail(400, 'Write the number or a few words.');
  goal.notes.push({ day: todayKey(), by: req.user._id, value: asked ? readNumber(req.body.value, 'Enter a number.') : null, text });
  await goal.save();
  return null;
}, 201));

// ── From here on only the Super Admin and the Operations Manager ────────────
router.use(finalSay);

router.get('/health', route((req) => health(req.companyOwnerId)));
router.get('/cash', route((req) => cashAhead(req.companyOwnerId)));
router.get('/clients', route((req) => clientsAndProjects(req.companyOwnerId)));

router.put('/targets', route(async (req) => {
  const { key, value } = req.body;
  if (!SIGNALS.some((s) => s.key === key)) throw fail(400, 'This figure has no target.');
  const change = value === '' || value === null || value === undefined ? { $unset: { [`targets.${key}`]: 1 } } : { $set: { [`targets.${key}`]: readNumber(value, 'Enter a number.') } };
  await FounderSetting.updateOne({ owner: req.companyOwnerId }, change, { upsert: true });
  return null;
}));

// ── Decisions ───────────────────────────────────────────────────────────────
const mayRead = (req) => ({ owner: req.companyOwnerId, $or: [{ by: req.user._id }, { shared: true }] });
const toLookBack = (req) => ({ owner: req.companyOwnerId, by: req.user._id, result: '', lookBackOn: { $ne: null, $lte: todayKey() } });

router.get('/decisions', route(async (req) => ({
  today: todayKey(),
  decisions: (await Decision.find(mayRead(req)).populate('by', 'name').sort('-decidedOn -createdAt').limit(500).lean()).map((d) => ({ ...d, mine: same(d.by, req.user) })),
})));

const findDecision = async (req) => {
  const decision = await Decision.findOne({ _id: req.params.id, owner: req.companyOwnerId, by: req.user._id });
  if (!decision) throw fail(404, 'Only whoever wrote a decision can change it.');
  return decision;
};
async function writeDecision(req, decision) {
  const data = pick(req.body, ['title', 'why', 'expected', 'decidedOn', 'lookBackOn', 'shared', 'result', 'learned']);
  if (data.lookBackOn === '') data.lookBackOn = null;
  for (const key of ['decidedOn', 'lookBackOn']) if (data[key] && !isDateKey(data[key])) throw fail(400, 'Choose a date.');
  decision.set(data);
  if (decision.decidedOn > todayKey()) throw fail(400, 'The day of the decision cannot be in the future.');
  if (decision.lookBackOn && decision.lookBackOn <= decision.decidedOn) throw fail(400, 'Look back on a day after the decision.');
  if (decision.isModified('result')) decision.closedOn = decision.result ? todayKey() : null;
  await decision.save();
  return { _id: decision._id };
}
router.post('/decisions', route((req) => writeDecision(req, new Decision({ owner: req.companyOwnerId, by: req.user._id })), 201));
router.patch('/decisions/:id', route(async (req) => writeDecision(req, await findDecision(req))));
router.delete('/decisions/:id', route(async (req) => { await (await findDecision(req)).deleteOne(); return null; }));

router.post('/setup/hide', route(async (req) => { await hideSetup(req.companyOwnerId); return null; }));

// ── The home page ───────────────────────────────────────────────────────────
router.get('/home', route(async (req) => {
  const owner = req.companyOwnerId;
  const [state, cash, week, decisions, setup] = await Promise.all([health(owner), cashAhead(owner), weekOf(owner), Decision.find(toLookBack(req)).select('title decidedOn lookBackOn').sort('lookBackOn').lean(), setupFor(owner, req.user)]);
  const goals = await goalsOf(owner, { known: state });
  return {
    today: state.today,
    counts: state.counts,
    signals: state.signals.filter((s) => ['bad', 'watch'].includes(s.state)).sort((a, b) => a.state.localeCompare(b.state)),
    months: state.months.slice(0, 6),
    cash: { start: cash.start, rate: cash.rate, lowest: cash.lowest, emptyOn: cash.emptyOn, late: cash.events.filter((e) => e.kind === 'client' && e.late).reduce((s, e) => s + e.amount, 0), soon: cash.events.filter((e) => e.kind === 'client' && e.day <= addDays(state.today, 30)).reduce((s, e) => s + e.amount, 0) },
    week,
    setup,
    goals: { elapsed: goals.elapsed, list: goals.goals.filter((g) => !g.dropped).map(({ _id, title, state: verdict, progress }) => ({ _id, title, state: verdict, progress })) },
    decisions,
  };
}));

module.exports = router;
