// The Business Development department: today, the projects it won, the month, its money and its incentives.
const express = require('express');
const BdMoney = require('../../models/BdMoney');
const IncentivePayout = require('../../models/IncentivePayout');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const Proposal = require('../../models/Proposal');
const { protect } = require('../../middleware/auth');
const { bdOnly, bdPeople, companyMembers, fail, finalSay, managersOnly, mine, paymentsOnly, peopleIn, pick, projectsFor, readDay, readPerson, route, runsAccounts, runsBd, same, settingsFor, teamOnly } = require('../../utils/bd/access');
const { measureTouches, touchesIn } = require('../../utils/bd/outreach');
const { TEAMS, TEAM_KEYS, teamOf, teamsOf } = require('../../utils/bd/teams');
const { FIGURES, incentives, monthFigures } = require('../../utils/bd/metrics');
const { handovers } = require('../../utils/bd/handovers');
const { stagesOf } = require('../../utils/bd/stages');
const { todoFor } = require('../../utils/bd/today');
const { addDays, addMonths, isMonthKey, todayKey } = require('../../utils/calendar');
const { tellUsers } = require('../../utils/notify');
const User = require('../../models/User');
const { getCurrencySetting, toUSD } = require('../../utils/currency');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect);

const cents = (n) => Math.round(n * 100) / 100;

// For the menu. Everybody signed in asks for it, so it answers with zeros instead of refusing.
router.get('/count', route(async (req) => {
  const [todo, connects, confirm] = await Promise.all([
    todoFor(req),
    runsAccounts(req.user) ? BdMoney.countDocuments({ owner: req.companyOwnerId, kind: 'connects', status: 'sent' }) : 0,
    runsAccounts(req.user) ? Project.find(await projectsFor(req)).distinct('_id').then((ids) => stagesOf(req.companyOwnerId, ids)).then((s) => s.filter((x) => x.state === 'clearing').length) : 0,
  ]);
  return { today: todo.items.length, confirm, connects };
}));

router.get('/today', bdOnly, route(async (req) => {
  const today = todayKey();
  const month = today.slice(0, 7);
  const [{ items, stages }, sentToday, sentMonth, open, won, people, setting, buyers, touches] = await Promise.all([
    todoFor(req),
    Proposal.find({ ...mine(req, 'by'), sentOn: today }).select('by team').lean(),
    Proposal.countDocuments({ ...mine(req, 'by'), sentOn: { $gte: `${month}-01`, $lte: today } }),
    Lead.countDocuments({ ...mine(req, 'bd'), status: { $in: Lead.OPEN } }),
    Lead.find({ ...mine(req, 'bd'), status: 'won', closedOn: { $gte: `${month}-01` } }).select('value currency').lean(),
    runsBd(req.user) ? bdPeople(req.companyOwnerId) : [],
    getCurrencySetting(req.companyOwnerId),
    Lead.find({ ...mine(req, 'bd'), team: 'fiverr', proposal: null, repliedOn: today }).select('bd').lean(),
    touchesIn(req.companyOwnerId, today, today, runsBd(req.user) ? null : req.user._id),
  ]);
  const fiverr = (x) => teamOf(x) === 'fiverr';
  const usd = (list, key) => cents(list.reduce((s, x) => s + toUSD(x[key] || 0, x.currency, setting.usdToPkrRate), 0));
  return {
    today,
    teams: teamsOf(req.user),
    items,
    stats: { sentToday: sentToday.length, buyersToday: buyers.length, contactedToday: measureTouches(touches).reached, sentMonth, open, won: won.length, wonValue: usd(won, 'value'), ready: usd(stages.filter((s) => s.state === 'ready'), 'amount'), requested: usd(stages.filter((s) => s.state === 'requested'), 'amount') },
    // What each BD logged today, for whoever leads them.
    team: people.filter((p) => p.role === 'bd').map((p) => ({
      _id: p._id, name: p.name, teams: teamsOf(p),
      upwork: sentToday.filter((x) => same(x.by, p) && !fiverr(x)).length,
      fiverr: sentToday.filter((x) => same(x.by, p) && fiverr(x)).length + buyers.filter((x) => same(x.bd, p)).length,
      outreach: measureTouches(touches.filter((t) => same(t.by, p))).reached,
    })),
    // The next payments, by the date their work should be finished.
    next: stages.filter((s) => s.state === 'planned').sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))).slice(0, 5),
  };
}));

// ── Fiverr: the offers we sent, and the buyers who wrote or ordered by themselves ────
router.get('/fiverr', bdOnly, teamOnly('fiverr'), route(async (req) => {
  const month = req.query.month || todayKey().slice(0, 7);
  if (!isMonthKey(month)) throw fail(400, 'Choose a month.');
  const days = { $gte: `${month}-01`, $lte: addDays(addMonths(`${month}-01`, 1), -1) };
  const manages = runsBd(req.user);
  const [settings, offers, buyers, people] = await Promise.all([
    settingsFor(req.companyOwnerId),
    Proposal.find({ ...mine(req, 'by'), team: 'fiverr', sentOn: days }).populate('by', 'name').populate('lead', 'clientName status value currency project').sort('-sentOn -createdAt').lean(),
    Lead.find({ ...mine(req, 'bd'), team: 'fiverr', proposal: null, repliedOn: days }).select('-draft -notes').populate('bd', 'name').sort('-repliedOn -createdAt').lean(),
    manages ? peopleIn(req.companyOwnerId, 'fiverr') : [],
  ]);
  return { today: todayKey(), month, manages, people, profiles: settings.fiverrProfiles, gigs: settings.gigs, niches: settings.niches, offers, buyers };
}));

// ── Who works in which team ──────────────────────────────────────────────────
router.get('/teams', managersOnly, route(async (req) => ({ people: (await bdPeople(req.companyOwnerId)).map((p) => ({ _id: p._id, name: p.name, role: p.role, teams: teamsOf(p) })) })));
router.put('/teams/:id', managersOnly, route(async (req) => {
  const teams = TEAM_KEYS.filter((t) => (Array.isArray(req.body.teams) ? req.body.teams : []).includes(t));
  if (!teams.length) throw fail(400, 'Choose at least one team.');
  const person = (await bdPeople(req.companyOwnerId)).find((p) => same(p, req.params.id));
  if (!person) throw fail(404, 'Choose somebody from the BD team.');
  if (person.role !== 'bd') throw fail(400, 'The BD Manager already works in every team.');
  const added = teams.filter((t) => !teamsOf(person).includes(t));
  await User.updateOne({ _id: person._id }, { bdTeams: teams });
  if (added.length) await tellUsers(req.companyOwnerId, [person._id], { title: `You are in the ${added.map((t) => TEAMS[t]).join(' and ')} team`, message: 'Your new pages are in the BD menu.', link: { fiverr: '/bd?tab=fiverr', outreach: '/bd?tab=outreach' }[added[0]] || '/bd?tab=log' });
  return null;
}));

router.get('/handovers', bdOnly, route(handovers));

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

// ── Withdrawals. Connects are in connects.js ─────────────────────────────────
router.get('/money', managersOnly, route(async (req) => {
  const settings = await settingsFor(req.companyOwnerId);
  return { today: todayKey(), profiles: [...settings.profiles, ...settings.fiverrProfiles], records: await BdMoney.find({ owner: req.companyOwnerId, kind: 'withdrawal' }).populate('by', 'name').sort('-day -createdAt').lean() };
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
  await readMoney(req, new BdMoney({ owner: req.companyOwnerId, kind: 'withdrawal', by: req.user._id })).save();
  return null;
}, 201));
router.patch('/money/:id', managersOnly, route(async (req) => {
  const record = await BdMoney.findOne({ _id: req.params.id, owner: req.companyOwnerId, kind: 'withdrawal' });
  if (!record) throw fail(404, 'Record not found.');
  await readMoney(req, record).save();
  return null;
}));
router.delete('/money/:id', managersOnly, route(async (req) => {
  if (!(await BdMoney.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId, kind: 'withdrawal' }))) throw fail(404, 'Record not found.');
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
router.get('/settings', managersOnly, route(async (req) => pick(await settingsFor(req.companyOwnerId), ['profiles', 'fiverrProfiles', 'gigs', 'niches', 'followUpDays', 'outreachDays', 'outreachTries'])));
router.put('/settings', managersOnly, route(async (req) => {
  const list = (value) => [...new Set((Array.isArray(value) ? value : []).map((v) => String(v).trim()).filter(Boolean))].slice(0, 40);
  const settings = await settingsFor(req.companyOwnerId);
  for (const key of ['profiles', 'fiverrProfiles', 'gigs', 'niches']) if (req.body[key] !== undefined) settings[key] = list(req.body[key]);
  for (const key of ['followUpDays', 'outreachDays', 'outreachTries']) if (req.body[key] !== undefined) settings[key] = Number(req.body[key]);
  await settings.save();
  return null;
}));

module.exports = router;
