// Who takes part, and what everybody earned.
const Employee = require('../../models/Employee');
const AvatarMonth = require('../../models/AvatarMonth');
const AvatarSetting = require('../../models/AvatarSetting');
const Avatar = require('../../models/Avatar');
const { artOf } = require('./art');
const User = require('../../models/User');
const { addDays, addMonths, todayKey } = require('../calendar');
const { hasFullAccess } = require('../roles');
const { addGoals, attendanceOf, lastDayOf, mondayOf, workBetween } = require('./events');
const { ATTENDANCE, CUT, PER_MONTH, POINTS, RULES, TEAM_GOAL, WEIGHTS, craftOf, levelFor, rankOf, suitFor } = require('./rules');

const monthOf = (day) => day.slice(0, 7);
const nextMonth = (month) => monthOf(addMonths(`${month}-01`, 1));
const sum = (list) => list.reduce((a, b) => a + b, 0);
const rulesIn = (doc) => ({
  weights: doc?.weights?.length === 5 ? doc.weights.map((w) => [...w]) : WEIGHTS,
  cut: doc?.cut?.length === 4 ? [...doc.cut] : CUT,
  points: { ...POINTS, ...doc?.points },
  teamGoal: doc?.teamGoal || TEAM_GOAL,
});

async function settingsOf(owner) {
  return AvatarSetting.findOneAndUpdate({ owner }, { $setOnInsert: { start: monthOf(todayKey()) } }, { upsert: true, new: true, setDefaultsOnInsert: true });
}
const takesPart = (settings, id) => settings.mode === 'all' || (settings.mode === 'some' && settings.people.some((p) => String(p) === String(id)));

// Everybody at the company: the active employees, and the logins that have no employee record.
async function peopleOf(owner) {
  const [employees, users, avatars] = await Promise.all([
    Employee.find({ owner, status: 'active' }).select('employeeName designation department manager dateOfJoining employmentType probationEndsOn confirmedOn shift').sort('employeeName').lean(),
    User.find({ $or: [{ _id: owner }, { companyOwner: owner }], status: 'active' }).select('name role employee createdAt').lean(),
    Avatar.find({ owner }).select('person rank art look').lean(),
  ]);
  const all = [
    ...employees.map((employee) => {
      const login = users.find((u) => String(u.employee) === String(employee._id));
      return { _id: employee._id, user: login?._id || null, role: login?.role || null, name: employee.employeeName, job: employee.designation || '', department: employee.department || '', manager: employee.manager, joined: employee.dateOfJoining, employee };
    }),
    ...users.filter((u) => !u.employee).map((u) => ({ _id: u._id, user: u._id, role: u.role, name: u.name, job: '', department: '', manager: null, joined: u.createdAt, employee: null })),
  ];
  return all.map((p) => {
    const own = avatars.find((s) => String(s.person) === String(p._id));
    let byJob = rankOf(p);
    const probation = p.employee?.probationEndsOn && !p.employee.confirmedOn && todayKey(p.employee.probationEndsOn) >= todayKey();
    if (probation && byJob < 3) byJob = 0;
    return { ...p, craft: craftOf(p), byJob, rank: own?.rank ?? byJob, chosen: own?.rank != null, art: artOf(own) };
  });
}

// One month for everybody: { person id: { points, total, suit, counts, log, expected, away } }.
async function countMonth(owner, people, month, rules, today = todayKey()) {
  const [first, last] = [`${month}-01`, lastDayOf(month)];
  // Weekly goals can start in the month before and end in the month after.
  const [work, attendance] = await Promise.all([workBetween(owner, people, mondayOf(first), addDays(mondayOf(last), 6)), attendanceOf(owner, people, month, today)]);
  const events = addGoals(work, people, rules.teamGoal).filter((e) => e.day >= first && e.day <= last);
  const week = mondayOf(today);
  const teamDone = work.filter((e) => e.rule === 'task' && e.day >= week).length;
  const result = new Map(people.map((p) => {
    const id = String(p._id);
    const mine = events.filter((e) => e.person === id);
    const days = attendance.get(id);
    const weights = rules.weights[p.rank];
    const raw = [0, 0, 0, 0, 0];
    const counts = {};
    for (const e of mine) {
      raw[e.part ?? RULES[e.rule][0]] += rules.points[e.rule];
      counts[e.rule] = (counts[e.rule] || 0) + 1;
    }
    // Days away must not cost anything: the rest of the month counts for the whole of it.
    const scale = days.expected ? days.days / days.expected : 1;
    // Where nobody writes attendance down, the other parts make up the hundred.
    const share = days.recorded ? 1 : 100 / (100 - weights[ATTENDANCE]);
    const points = raw.map((n, i) => {
      if (i === ATTENDANCE) return days.expected && days.recorded ? Math.min(weights[i], Math.round((weights[i] * days.onTime) / days.expected)) : 0;
      return Math.min(weights[i] * share, n * scale);
    });
    const rounded = points.map(Math.round);
    const total = Math.min(100, sum(rounded));
    if (days.recorded && days.onTime >= days.expected && days.expected) counts.steady = 1;
    const thisWeek = work.filter((e) => e.person === id && e.day >= week);
    const most = weights.map((n, i) => (i === ATTENDANCE && !days.recorded ? 0 : Math.round(n * share)));
    return [id, { most, points: rounded, total, suit: suitFor(total, rules.cut), counts, log: mine.sort((a, b) => b.day.localeCompare(a.day)), days, thisWeek }];
  }));
  result.teamDone = teamDone;
  return result;
}

// Writes finished months down once, with the rules that were valid then. The first days of a month leave room for
// late corrections, so until the 5th the month before is still counted live.
async function finishMonths(settings, people, today) {
  const { owner } = settings;
  const now = monthOf(today);
  const settled = Number(today.slice(8)) >= 5 ? now : monthOf(addMonths(`${now}-01`, -1));
  const live = [];
  const saved = await AvatarMonth.find({ owner }).distinct('month');
  for (let month = settings.start; month < now; month = nextMonth(month)) {
    if (settings.next && month >= settings.next.from) await useNext(settings);
    if (saved.includes(month)) continue;
    const counted = await countMonth(owner, people, month, rulesIn(settings), lastDayOf(month));
    const rows = people.filter((p) => takesPart(settings, p._id) && (!p.joined || monthOf(todayKey(new Date(p.joined))) <= month)).map((p) => {
      const c = counted.get(String(p._id));
      return { owner, person: p._id, month, rank: p.rank, points: c.points, total: c.total, suit: c.suit, counts: c.counts };
    });
    if (month < settled) {
      // Two people can open the page at the same moment; the first one wins.
      if (rows.length) await AvatarMonth.insertMany(rows, { ordered: false }).catch((err) => { if (err.code !== 11000) throw err; });
    } else live.push(...rows);
  }
  if (settings.next && now >= settings.next.from) await useNext(settings);
  return live;
}
async function useNext(settings) {
  const { weights, cut, points, teamGoal } = settings.next;
  settings.set({ weights, cut, points, teamGoal, next: null });
  await settings.save();
}

const monthsHere = (joined, today) => {
  if (!joined) return 0;
  const from = todayKey(new Date(joined));
  const months = (Number(today.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(from.slice(5, 7)) - (today.slice(8) < from.slice(8) ? 1 : 0);
  return Math.max(0, months);
};

// Counting reads nineteen collections, and every home page asks for it. So one count serves everybody for a minute.
const KEEP = 60 * 1000;
const kept = new Map(); // owner -> { at, state }
const forget = (owner) => kept.delete(String(owner));
function stateOf(owner) {
  const key = String(owner);
  const had = kept.get(key);
  if (had && Date.now() - had.at < KEEP && had.day === todayKey()) return had.state;
  const entry = { at: Date.now(), day: todayKey(), state: countAll(owner) };
  kept.set(key, entry);
  // A count that failed is not kept.
  entry.state.catch(() => { if (kept.get(key) === entry) kept.delete(key); });
  return entry.state;
}

// Everything the pages show, for everybody who takes part.
async function countAll(owner) {
  const today = todayKey();
  const settings = await settingsOf(owner);
  const everybody = await peopleOf(owner);
  const live = await finishMonths(settings, everybody, today);
  const rules = rulesIn(settings);
  const [counted, saved] = await Promise.all([countMonth(owner, everybody, monthOf(today), rules, today), AvatarMonth.find({ owner }).sort('month').lean()]);
  const members = everybody.filter((p) => takesPart(settings, p._id)).map((p) => {
    const month = counted.get(String(p._id));
    const past = [...saved, ...live].filter((m) => String(m.person) === String(p._id));
    const months = monthsHere(p.joined, today);
    const lifetime = sum(past.map((m) => m.total)) + month.total + months * PER_MONTH;
    // The card earned last month stays for this one, so nobody goes back to nothing on the 1st.
    const last = past.find((m) => nextMonth(m.month) === monthOf(today));
    return { ...p, ...month, card: Math.max(month.suit, last?.suit || 0), past, months, lifetime, level: levelFor(lifetime) };
  });
  return { today, settings, rules, everybody, members, teamDone: counted.teamDone };
}

const seesPoints = (user, p) => String(p.user) === String(user._id) || String(p._id) === String(user.employee) || hasFullAccess(user) || user.role === 'hr' || (!!p.manager && String(p.manager) === String(user._id));

module.exports = { monthOf, nextMonth, rulesIn, settingsOf, takesPart, peopleOf, stateOf, forget, seesPoints };
