// The company's goals for a quarter. What the ERP can count, it counts.
const CompanyGoal = require('../../models/CompanyGoal');
const Lead = require('../../models/Lead');
const ProjectPlan = require('../../models/ProjectPlan');
const Proposal = require('../../models/Proposal');
const Employee = require('../../models/Employee');
const { monthResult } = require('../accounts/closing');
const { addMonths, todayKey } = require('../calendar');
const { health } = require('./health');

// `adds` = it grows during the quarter, from zero. The others are a level that is reached or not.
const MEASURES = [
  { key: 'income', label: 'Income', unit: 'PKR', adds: true, better: 'higher' },
  { key: 'profit', label: 'Profit', unit: 'PKR', adds: true, better: 'higher' },
  { key: 'clientsWon', label: 'Clients won', unit: 'clients', adds: true, better: 'higher' },
  { key: 'proposals', label: 'Proposals sent', unit: 'proposals', adds: true, better: 'higher' },
  { key: 'delivered', label: 'Projects delivered', unit: 'projects', adds: true, better: 'higher' },
  { key: 'hired', label: 'People hired', unit: 'people', adds: true, better: 'higher' },
  { key: 'runway', label: 'How long the money lasts', unit: 'months', better: 'higher' },
  { key: 'margin', label: 'Profit margin', unit: '%', better: 'higher' },
  { key: 'topClient', label: 'Income from the biggest client', unit: '%', better: 'lower' },
  { key: 'rating', label: 'Client rating', unit: 'of 5', better: 'higher' },
  { key: 'onTime', label: 'Projects delivered on time', unit: '%', better: 'higher' },
  { key: 'utilisation', label: 'Time spent on projects', unit: '%', better: 'higher' },
];
const byKey = Object.fromEntries(MEASURES.map((m) => [m.key, m]));

const quarterOf = (day) => `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
const monthsOf = (quarter) => [1, 2, 3].map((n) => `${quarter.slice(0, 4)}-${String((Number(quarter[6]) - 1) * 3 + n).padStart(2, '0')}`);

async function counted(owner, quarter, keys) {
  const months = monthsOf(quarter);
  const [from, to] = [`${months[0]}-01`, addMonths(`${months[0]}-01`, 3)]; // `to` is the first day after it
  const days = { $gte: from, $lt: to };
  const has = (...list) => list.some((k) => keys.has(k));
  const [results, clientsWon, proposals, delivered, hired] = await Promise.all([
    has('income', 'profit') ? Promise.all(months.map((m) => monthResult(owner, m))) : [],
    has('clientsWon') ? Lead.countDocuments({ owner, status: 'won', closedOn: days }) : 0,
    has('proposals') ? Proposal.countDocuments({ owner, sentOn: days }) : 0,
    has('delivered') ? ProjectPlan.countDocuments({ owner, deliveredOn: days }) : 0,
    has('hired') ? Employee.countDocuments({ owner, dateOfJoining: { $gte: new Date(from), $lt: new Date(to) } }) : 0,
  ]);
  const total = (key) => results.reduce((s, r) => s + r[key], 0);
  return { income: total('income'), profit: total('profit'), clientsWon, proposals, delivered, hired };
}

// How much of the quarter is over, 0 to 1.
function elapsed(quarter, today) {
  const start = `${monthsOf(quarter)[0]}-01`;
  const [a, b, now] = [start, addMonths(start, 3), today].map((d) => new Date(d).getTime());
  return Math.min(Math.max((now - a) / (b - a), 0), 1);
}

function standing(goal, value, time) {
  if (goal.dropped) return { state: 'dropped', progress: null };
  if (value === null) return { state: 'unknown', progress: null };
  const lower = goal.target < goal.start || (byKey[goal.measure]?.better === 'lower');
  const met = lower ? value <= goal.target : value >= goal.target;
  const way = goal.target - goal.start;
  const progress = met ? 100 : way ? Math.min(Math.max(Math.round(((value - goal.start) / way) * 100), 0), 99) : 0;
  if (met) return { state: 'met', progress };
  if (time >= 1) return { state: 'missed', progress };
  return { state: progress / 100 >= time - 0.1 ? 'on_track' : 'behind', progress };
}

async function goalsOf(owner, { quarter, lead = null, known = null } = {}) {
  const today = todayKey();
  const wanted = quarter || quarterOf(today);
  const goals = await CompanyGoal.find({ owner, quarter: wanted, ...(lead && { lead }) }).populate('lead notes.by', 'name').sort('dropped createdAt').lean();
  const keys = new Set(goals.map((g) => g.measure).filter(Boolean));
  const levels = [...keys].some((k) => !byKey[k]?.adds);
  // A level is only known for today, so an earlier quarter shows the last note instead.
  const current = wanted === quarterOf(today);
  const [sums, signals] = await Promise.all([counted(owner, wanted, keys), levels && current ? known || health(owner) : null]);
  const time = elapsed(wanted, today);
  return {
    quarter: wanted, today, elapsed: Math.round(time * 100),
    goals: goals.map((g) => {
      const measure = byKey[g.measure];
      const noted = [...g.notes].reverse().find((n) => n.value !== null)?.value;
      const value = !measure ? noted ?? g.start : measure.adds ? sums[g.measure] : signals ? signals.signals.find((s) => s.key === g.measure).value : noted ?? null;
      return { ...g, unit: measure?.unit || g.unit, counted: !!measure, value, ...standing(g, value, time) };
    }),
  };
}

module.exports = { MEASURES, byKey, goalsOf, quarterOf };
