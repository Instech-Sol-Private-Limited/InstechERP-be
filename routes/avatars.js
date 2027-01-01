// Everybody's card: the rank follows the job, the card of the month (called suit here) follows the points, the level follows the whole time here.
// The page is called Cards. The address of this route and the names in the database are from when these were avatars.
const express = require('express');
const readJson = require('../utils/security/json');
const mongoose = require('mongoose');
const Recognition = require('../models/Recognition');
const Avatar = require('../models/Avatar');
const { protect } = require('../middleware/auth');
const { addDays, todayKey } = require('../utils/calendar');
const { fail, finalSay, route, same } = require('../utils/hr/access');
const { tellUsers } = require('../utils/notify');
const { hasFullAccess } = require('../utils/roles');
const { forget, monthOf, nextMonth, peopleOf, rulesIn, seesPoints, settingsOf, stateOf, takesPart } = require('../utils/avatars/count');
const { mondayOf } = require('../utils/avatars/events');
const { cleanArt } = require('../utils/avatars/art');
const { ATTENDANCE, RULES, questFor } = require('../utils/avatars/rules');

const router = express.Router();
router.use(protect, readJson());
// Whoever changes something sees it at once.
router.use((req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => forget(req.companyOwnerId));
  next();
});

const THANKS_A_WEEK = 3;
const ownId = (req) => String(req.user.employee || req.user._id);
const isId = (id) => mongoose.isValidObjectId(id);
// Nobody confirms their own; it is for the manager, and without one for HR.
const confirms = (user, p) => String(p._id) !== String(user.employee || user._id) && (hasFullAccess(user) || same(p.manager, user) || (user.role === 'hr' && !p.manager));

// What the card says for a login without an employee record.
const TITLES = { superadmin: 'Founder', operations_manager: 'Operations Manager', project_manager: 'Project Manager', bd_manager: 'BD Manager', bd: 'Business Development', hr: 'HR', accountant: 'Accounts', admin: 'Administration', developer: 'Developer' };
const brief = (p) => ({ _id: p._id, name: p.name, job: p.job || (!p.employee && TITLES[p.role]) || '', department: p.department, rank: p.rank, craft: p.craft, art: p.art });

async function meIn(req) {
  const state = await stateOf(req.companyOwnerId);
  const me = state.members.find((p) => String(p._id) === ownId(req));
  if (!me) throw fail(404, 'The cards are not switched on for you.');
  return { ...state, me };
}

// What this person has to confirm, also when they have no card themselves.
async function toConfirm(req) {
  const waiting = await Recognition.find({ owner: req.companyOwnerId, status: 'waiting' }).sort('day').lean();
  if (!waiting.length) return [];
  const people = await peopleOf(req.companyOwnerId);
  return waiting.map((w) => ({ w, p: people.find((p) => same(p._id, w.person)) })).filter(({ p }) => p && confirms(req.user, p))
    .map(({ w, p }) => ({ _id: w._id, kind: w.kind, text: w.text, day: w.day, name: p.name, job: p.job }));
}

router.get('/on', route(async (req) => {
  const settings = await settingsOf(req.companyOwnerId);
  return { on: takesPart(settings, ownId(req)), manages: hasFullAccess(req.user), waiting: settings.mode === 'off' ? 0 : (await toConfirm(req)).length };
}));

router.get('/waiting', route(toConfirm));

router.get('/me', route(async (req) => {
  const { me, rules, settings, today, teamDone } = await meIn(req);
  const [claims, sent] = await Promise.all([
    Recognition.find({ owner: req.companyOwnerId, person: me._id, kind: { $ne: 'thanks' }, $or: [{ status: 'waiting' }, { status: 'declined', answeredOn: { $gte: addDays(today, -14) } }] }).sort('-day').lean(),
    Recognition.find({ by: req.user._id, kind: 'thanks', day: { $gte: mondayOf(today) } }).select('person').lean(),
  ]);
  const [rule, count, part] = questFor(me.role);
  return {
    ...brief(me),
    today,
    month: { points: me.points, most: me.most, total: me.total, suit: me.suit, card: me.card, expected: me.days.expected, away: me.days.days - me.days.expected, recorded: me.days.recorded },
    team: { count: rules.teamGoal, done: Math.min(rules.teamGoal, teamDone), points: rules.points.team },
    level: me.level, lifetime: me.lifetime, months: me.months,
    log: me.log.slice(0, 12).map((e) => ({ day: e.day, text: e.text, part: e.part ?? RULES[e.rule][0], points: rules.points[e.rule] })),
    quest: { rule, count, part, done: Math.min(count, me.thisWeek.filter((e) => e.rule === rule).length), points: rules.points.quest },
    past: me.past.map((m) => ({ month: m.month, rank: m.rank, suit: m.suit, total: m.total })),
    counts: [...me.past, me].reduce((all, m) => { for (const [k, n] of Object.entries(m.counts || {})) all[k] = (all[k] || 0) + n; return all; }, {}),
    cut: rules.cut, points: rules.points,
    showSuits: settings.showSuits,
    claims: claims.map(({ _id, kind, text, day, status }) => ({ _id, kind, text, day, status })),
    thanksLeft: Math.max(0, THANKS_A_WEEK - sent.length),
    thanked: sent.map((s) => s.person),
  };
}));

// The small line on the home page.
router.get('/today', route(async (req) => {
  const state = await stateOf(req.companyOwnerId);
  const me = state.members.find((p) => String(p._id) === ownId(req));
  if (!me) return null;
  return { ...brief(me), total: me.total, suit: me.suit, card: me.card, level: me.level, lifetime: me.lifetime };
}));

router.get('/team', route(async (req) => {
  const { members, rules, teamDone, today } = await stateOf(req.companyOwnerId);
  if (!hasFullAccess(req.user) && !members.some((p) => String(p._id) === ownId(req))) throw fail(404, 'The cards are not switched on for you.');
  return {
    today,
    goal: { count: rules.teamGoal, done: Math.min(rules.teamGoal, teamDone), points: rules.points.team },
    people: members.map((p) => {
      const sees = seesPoints(req.user, p);
      return { ...brief(p), me: String(p._id) === ownId(req), level: p.level, ...(sees && { total: p.total, points: p.points, most: p.most }) };
    }),
  };
}));

router.get('/rules', route(async (req) => {
  const owner = req.companyOwnerId;
  const [settings, people] = await Promise.all([settingsOf(owner), peopleOf(owner)]);
  const manages = hasFullAccess(req.user);
  if (!manages && !takesPart(settings, ownId(req))) throw fail(404, 'The cards are not switched on for you.');
  return {
    manages, ...rulesIn(settings), parts: Object.fromEntries(Object.entries(RULES).map(([k, [part]]) => [k, part])),
    next: settings.next ? { from: settings.next.from, ...(manages && rulesIn(settings.next)) } : null,
    startsOn: `${nextMonth(monthOf(todayKey()))}-01`,
    ...(manages && {
      mode: settings.mode, chosen: settings.people, showSuits: settings.showSuits,
      people: people.map((p) => ({ _id: p._id, name: p.name, job: p.job, department: p.department, rank: p.rank, byJob: p.byJob, chosen: p.chosen })),
    }),
  };
}));

// Who takes part, and what colleagues see. This works at once.
router.put('/settings', finalSay, route(async (req) => {
  const { mode, people, showSuits } = req.body;
  const settings = await settingsOf(req.companyOwnerId);
  if (mode !== undefined) settings.mode = mode;
  if (people !== undefined) {
    if (!Array.isArray(people) || !people.every(isId)) throw fail(400, 'Choose the people from the list.');
    const known = (await peopleOf(req.companyOwnerId)).map((p) => String(p._id));
    settings.people = [...new Set(people.map(String))].filter((id) => known.includes(id));
  }
  if (settings.mode === 'some' && !settings.people.length) throw fail(400, 'Choose at least one person.');
  if (showSuits !== undefined) settings.showSuits = !!showSuits;
  await settings.save();
  return null;
}));

const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
router.put('/rules', finalSay, route(async (req) => {
  const { weights, cut, points, teamGoal } = req.body;
  if (!Array.isArray(weights) || weights.length !== 5 || !weights.every((w) => Array.isArray(w) && w.length === 5 && w.every((n) => whole(n, 0, 100)))) throw fail(400, 'Check the numbers of the ranks.');
  if (!weights.every((w) => w.reduce((a, b) => a + b, 0) === 100)) throw fail(400, 'The five parts of every rank must add up to 100.');
  if (!weights.every((w) => w[ATTENDANCE] <= 60)) throw fail(400, 'Attendance can be 60 at most.');
  if (!Array.isArray(cut) || cut.length !== 4 || !cut.every((c, i) => whole(c, 1, 100) && (!i || c > cut[i - 1]))) throw fail(400, 'Every card must need more points than the one before it.');
  if (!points || !Object.keys(RULES).every((k) => whole(points[k], 0, 20))) throw fail(400, 'Points go from 0 to 20.');
  if (!whole(teamGoal, 1, 500)) throw fail(400, 'The team goal goes from 1 to 500.');
  const settings = await settingsOf(req.companyOwnerId);
  settings.next = { from: nextMonth(monthOf(todayKey())), weights, cut, points: Object.fromEntries(Object.keys(RULES).map((k) => [k, points[k]])), teamGoal };
  await settings.save();
  return null;
}));
router.delete('/rules', finalSay, route(async (req) => {
  const settings = await settingsOf(req.companyOwnerId);
  settings.next = null;
  await settings.save();
  return null;
}));

router.put('/rank/:person', finalSay, route(async (req) => {
  const { rank } = req.body;
  if (rank !== null && !whole(rank, 0, 4)) throw fail(400, 'Choose a rank.');
  const person = (await peopleOf(req.companyOwnerId)).find((p) => String(p._id) === req.params.person);
  if (!person) throw fail(404, 'This person was not found.');
  await Avatar.updateOne({ person: person._id }, { $set: { rank }, $setOnInsert: { owner: req.companyOwnerId } }, { upsert: true });
  return null;
}));

// The person on somebody's own card: a ready one, or a face drawn from their photo on their own device.
router.put('/art', route(async (req) => {
  const { me } = await meIn(req);
  const art = req.body.art === null ? null : cleanArt(req.body.art);
  if (req.body.art && !art) throw fail(400, 'This card could not be saved. Please try the photo again.');
  await Avatar.updateOne({ person: me._id }, { $set: { art, look: null }, $setOnInsert: { owner: req.companyOwnerId } }, { upsert: true });
  return null;
}));

router.post('/thanks', route(async (req) => {
  const { me, members, today } = await meIn(req);
  const to = members.find((p) => String(p._id) === String(req.body.person));
  if (!to) throw fail(404, 'Choose a colleague.');
  if (same(to._id, me._id)) throw fail(400, 'Thank somebody else.');
  const sent = await Recognition.find({ by: req.user._id, kind: 'thanks', day: { $gte: mondayOf(today) } }).select('person').lean();
  if (sent.some((s) => same(s.person, to._id))) throw fail(409, `You already thanked ${to.name} this week.`);
  if (sent.length >= THANKS_A_WEEK) throw fail(409, `You can thank ${THANKS_A_WEEK} colleagues a week.`);
  const thanks = await Recognition.create({ owner: req.companyOwnerId, kind: 'thanks', person: to._id, by: req.user._id, text: req.body.text, day: today, status: 'confirmed', answeredOn: today });
  tellUsers(req.companyOwnerId, [to.user], { title: `${req.user.name} thanked you`, message: thanks.text, link: '/cards' });
  return null;
}, 201));

router.post('/learned', route(async (req) => {
  const { me, everybody, today } = await meIn(req);
  if (!['skill', 'course', 'teach'].includes(req.body.kind)) throw fail(400, 'Choose what it is.');
  if ((await Recognition.countDocuments({ person: me._id, status: 'waiting' })) >= 5) throw fail(409, 'Five of yours are still waiting for an answer.');
  const claim = await Recognition.create({ owner: req.companyOwnerId, kind: req.body.kind, person: me._id, by: req.user._id, text: req.body.text, day: today });
  const manager = me.manager ? [me.manager] : everybody.filter((p) => p.role === 'hr' && !same(p._id, me._id)).map((p) => p.user);
  const answerers = manager.length ? manager : everybody.filter((p) => hasFullAccess(p) && !same(p._id, me._id)).map((p) => p.user);
  tellUsers(req.companyOwnerId, answerers, { title: `${me.name} learned something`, message: `${claim.text}. Please confirm it.`, link: '/cards?tab=confirm' });
  return null;
}, 201));
router.delete('/learned/:id', route(async (req) => {
  const gone = await Recognition.findOneAndDelete({ _id: req.params.id, person: ownId(req), kind: { $ne: 'thanks' }, status: { $ne: 'confirmed' } });
  if (!gone) throw fail(404, 'This was already answered.');
  return null;
}));
router.post('/learned/:id/answer', route(async (req) => {
  const claim = await Recognition.findOne({ _id: req.params.id, owner: req.companyOwnerId, status: 'waiting' });
  const person = claim && (await peopleOf(req.companyOwnerId)).find((p) => same(p._id, claim.person));
  if (!person || !confirms(req.user, person)) throw fail(404, 'This was already answered.');
  claim.set({ status: req.body.ok ? 'confirmed' : 'declined', answeredBy: req.user._id, answeredOn: todayKey() });
  await claim.save();
  tellUsers(req.companyOwnerId, [person.user], { title: req.body.ok ? 'What you learned is confirmed' : 'What you learned was not confirmed', message: claim.text, link: '/cards' });
  return null;
}));

module.exports = router;
