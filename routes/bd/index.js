// The Business Development department: today, the projects it won, the month, its money and its incentives.
const express = require('express');
const BdMoney = require('../../models/BdMoney');
const IncentivePayout = require('../../models/IncentivePayout');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const Proposal = require('../../models/Proposal');
const { protect } = require('../../middleware/auth');
const { bdOnly, bdPeople, companyMembers, fail, finalSay, managersOnly, mine, paymentsOnly, pick, projectsFor, readDay, readPerson, route, runsAccounts, runsBd, same, settingsFor } = require('../../utils/bd/access');
const { FIGURES, incentives, monthFigures } = require('../../utils/bd/metrics');
const { stagesOf } = require('../../utils/bd/stages');
const { todoFor } = require('../../utils/bd/today');
const { milestoneTracker } = require('../../utils/projects/milestones');
const { addMonths, isMonthKey, todayKey } = require('../../utils/calendar');
const { getCurrencySetting, toUSD } = require('../../utils/currency');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect);

const cents = (n) => Math.round(n * 100) / 100;

// For the menu. Everybody signed in asks for it, so it answers with zeros instead of refusing.
router.get('/count', route(async (req) => {
  const [todo, confirm] = await Promise.all([
    todoFor(req),
    runsAccounts(req.user) ? Project.find(await projectsFor(req)).distinct('_id').then((ids) => stagesOf(req.companyOwnerId, ids)).then((s) => s.filter((x) => x.state === 'clearing').length) : 0,
  ]);
  return { today: todo.items.filter((i) => !i.waits).length, confirm };
}));

router.get('/today', bdOnly, route(async (req) => {
  const today = todayKey();
  const month = today.slice(0, 7);
  const [{ items, stages }, sentToday, sentMonth, open, won, people, setting] = await Promise.all([
    todoFor(req),
    Proposal.find({ ...mine(req, 'by'), sentOn: today }).select('by').lean(),
    Proposal.countDocuments({ ...mine(req, 'by'), sentOn: { $gte: `${month}-01`, $lte: today } }),
    Lead.countDocuments({ ...mine(req, 'bd'), status: { $in: Lead.OPEN } }),
    Lead.find({ ...mine(req, 'bd'), status: 'won', closedOn: { $gte: `${month}-01` } }).select('value currency').lean(),
    runsBd(req.user) ? bdPeople(req.companyOwnerId) : [],
    getCurrencySetting(req.companyOwnerId),
  ]);
  const usd = (list, key) => cents(list.reduce((s, x) => s + toUSD(x[key] || 0, x.currency, setting.usdToPkrRate), 0));
  return {
    today,
    items,
    stats: { sentToday: sentToday.length, sentMonth, open, won: won.length, wonValue: usd(won, 'value'), ready: usd(stages.filter((s) => s.state === 'ready'), 'amount'), requested: usd(stages.filter((s) => s.state === 'requested'), 'amount') },
    // What each BD logged today, for whoever leads them.
    team: people.filter((p) => p.role === 'bd').map((p) => ({ _id: p._id, name: p.name, sent: sentToday.filter((x) => same(x.by, p)).length })),
    // The next payments, by the date their work should be finished.
    next: stages.filter((s) => s.state === 'planned').sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))).slice(0, 5),
  };
}));

router.get('/projects', bdOnly, route(async (req) => {
  const filter = await projectsFor(req);
  const [rows, money] = await Promise.all([milestoneTracker(filter), Project.find(filter).select('type currency fixedAmount hourlyRate totalEarned bd').populate('bd', 'name').lean()]);
  const [stages, people] = await Promise.all([stagesOf(req.companyOwnerId, rows.map((p) => p._id)), runsBd(req.user) ? bdPeople(req.companyOwnerId) : []]);
  return {
    today: todayKey(), manages: runsBd(req.user), people,
    projects: rows.map((p) => {
      const own = stages.filter((s) => same(s.project, p._id));
      return { ...p, ...money.find((m) => same(m, p)), milestones: p.milestones.map((m) => { const s = own.find((x) => same(x.milestone, m._id)); return { ...m, payment: s ? { amount: s.amount, currency: s.currency, state: s.state } : null }; }) };
    }),
  };
}));

// Who won it: decides whose project it is, and whose incentive.
router.put('/projects/:id/bd', managersOnly, route(async (req) => {
  const bd = req.body.bd ? await readPerson(req, req.body.bd) : null;
  const done = await Project.findOneAndUpdate({ _id: req.params.id, user: { $in: await companyMembers(req.companyOwnerId) } }, { bd });
  if (!done) throw fail(404, 'Project not found.');
  return null;
}));

// ── The month ───────────────────────────────────────────────────────────────
router.get('/figures', managersOnly, route(async (req) => {
  const month = req.query.month || todayKey().slice(0, 7);
  if (!isMonthKey(month)) throw fail(400, 'Choose a month.');
  const owner = req.companyOwnerId;
  const [settings, people] = await Promise.all([settingsFor(owner), bdPeople(owner)]);
  const before = addMonths(`${month}-01`, -1).slice(0, 7);
  const [now, last] = await Promise.all([monthFigures(owner, month, people), monthFigures(owner, before, [])]);
  const figures = FIGURES.map((f) => {
    const target = settings.targets.get(f.key) ?? null;
    const value = now.all[f.key];
    return { ...f, value, target, met: value === null || target === null ? null : f.better === 'lower' ? value <= target : value >= target };
  });
  return { ...now, last: last.all, figures, canSetTargets: hasFullAccess(req.user) };
}));

router.put('/targets', finalSay, route(async (req) => {
  const settings = await settingsFor(req.companyOwnerId);
  for (const { key, unit } of FIGURES) {
    const value = req.body[key];
    if (value === undefined) continue;
    if (value === '' || value === null) settings.targets.delete(key);
    else if (!(Number(value) >= 0) || (unit === '%' && Number(value) > 100)) throw fail(400, 'A target must be a number, and a share is at most 100.');
    else settings.targets.set(key, Number(value));
  }
  await settings.save();
  return null;
}));

// ── Connects and withdrawals ────────────────────────────────────────────────
router.get('/money', managersOnly, route(async (req) => {
  const settings = await settingsFor(req.companyOwnerId);
  return { today: todayKey(), profiles: settings.profiles, records: await BdMoney.find({ owner: req.companyOwnerId }).populate('by', 'name').sort('-day -createdAt').lean() };
}));
const readMoney = (req, record) => {
  const data = pick(req.body, ['profile', 'amount', 'fee', 'note']);
  if (data.fee === '') data.fee = 0;
  if (req.body.day !== undefined) data.day = readDay(req.body.day, { past: true });
  if (req.body.expectedOn !== undefined) data.expectedOn = readDay(req.body.expectedOn);
  if (req.body.arrivedOn !== undefined) data.arrivedOn = readDay(req.body.arrivedOn, { past: true });
  return record.set(data);
};
router.post('/money', managersOnly, route(async (req) => {
  await readMoney(req, new BdMoney({ owner: req.companyOwnerId, kind: req.body.kind, by: req.user._id })).save();
  return null;
}, 201));
router.patch('/money/:id', managersOnly, route(async (req) => {
  const record = await BdMoney.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!record) throw fail(404, 'Record not found.');
  await readMoney(req, record).save();
  return null;
}));
router.delete('/money/:id', managersOnly, route(async (req) => {
  if (!(await BdMoney.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId }))) throw fail(404, 'Record not found.');
  return null;
}));

// ── Incentives ──────────────────────────────────────────────────────────────
// This is pay: BDs see their own, and a regular admin sees nobody's.
const seesAll = (user) => runsAccounts(user) || user.role === 'bd_manager';
router.get('/incentives', paymentsOnly, route(async (req) => {
  if (req.user.role === 'admin') throw fail(403, 'Incentives are for BD and Accounts.');
  const settings = await settingsFor(req.companyOwnerId);
  const all = seesAll(req.user);
  return { ...(await incentives(req.companyOwnerId, settings, all ? null : req.user._id)), standard: settings.incentivePercent, all, canPay: runsAccounts(req.user), canSetRates: hasFullAccess(req.user) };
}));
const notOwn = (req, person) => {
  if (req.user.role !== 'superadmin' && same(person, req.user)) throw fail(403, 'Someone else has to decide about your own money.');
};
router.post('/incentives/payouts', route(async (req) => {
  if (!runsAccounts(req.user)) throw fail(403, 'Accounts records what was paid.');
  notOwn(req, req.body.user);
  const settings = await settingsFor(req.companyOwnerId);
  const person = (await incentives(req.companyOwnerId, settings)).people.find((p) => same(p, req.body.user));
  if (!person) throw fail(404, 'This person has no incentives.');
  const amount = Number(req.body.amount);
  if (!(amount > 0) || amount > person.left + 0.005) throw fail(400, person.left > 0 ? `Only $${person.left} is left to pay.` : 'Everything has been paid.');
  await IncentivePayout.create({ owner: req.companyOwnerId, user: person._id, day: readDay(req.body.day, { past: true }) || todayKey(), amount, note: req.body.note || '', by: req.user._id });
  return null;
}, 201));
router.delete('/incentives/payouts/:id', route(async (req) => {
  if (!runsAccounts(req.user)) throw fail(403, 'Accounts records what was paid.');
  const payout = await IncentivePayout.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!payout) throw fail(404, 'Payment not found.');
  notOwn(req, payout.user);
  await payout.deleteOne();
  return null;
}));
router.put('/incentives/rate', finalSay, route(async (req) => {
  const percent = Number(req.body.percent);
  if (req.body.percent === '' || !(percent >= 0 && percent <= 100)) throw fail(400, 'Enter a percentage between 0 and 100.');
  const settings = await settingsFor(req.companyOwnerId);
  if (!req.body.user) settings.incentivePercent = percent;
  else {
    notOwn(req, req.body.user);
    settings.rates = [...settings.rates.filter((r) => !same(r.user, req.body.user)), { user: req.body.user, percent }];
  }
  await settings.save();
  return null;
}));

// ── Settings ────────────────────────────────────────────────────────────────
router.get('/settings', managersOnly, route(async (req) => pick(await settingsFor(req.companyOwnerId), ['profiles', 'niches', 'followUpDays'])));
router.put('/settings', managersOnly, route(async (req) => {
  const list = (value) => [...new Set((Array.isArray(value) ? value : []).map((v) => String(v).trim()).filter(Boolean))].slice(0, 40);
  const settings = await settingsFor(req.companyOwnerId);
  if (req.body.profiles !== undefined) settings.profiles = list(req.body.profiles);
  if (req.body.niches !== undefined) settings.niches = list(req.body.niches);
  if (req.body.followUpDays !== undefined) settings.followUpDays = Number(req.body.followUpDays);
  await settings.save();
  return null;
}));

module.exports = router;
