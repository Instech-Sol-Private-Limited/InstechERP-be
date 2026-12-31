// Is the company moving in the right direction? A short list of figures, each with where it was before and what counts
// as good. The same figures as on the department pages, read from the same places.
const CompanySnapshot = require('../../models/CompanySnapshot');
const Employee = require('../../models/Employee');
const FounderSetting = require('../../models/FounderSetting');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const Proposal = require('../../models/Proposal');
const { fullMonths } = require('../accounts/fullMonths');
const { accountsFigures, previousMonths } = require('../accounts/metrics');
const { settingsFor } = require('../accounts/settings');
const { addDays, addMonths, todayKey } = require('../calendar');
const { companyMembers } = require('../projects/access');
const { deliveryFigures } = require('../projects/metrics');
const { clientsAndProjects } = require('./clients');

// `good` and `watch` are where a figure starts to be good, and where it stops being merely something to watch.
// Common advice for small service companies: three months of cash, no client above a quarter of the income,
// about three quarters of the working time on client work. Whoever runs the company can change `good`.
const SIGNALS = [
  { key: 'runway', group: 'money', label: 'How long the money lasts', unit: 'months', better: 'higher', good: 3, watch: 1.5, about: 'The money in all accounts, at the spending of the last three full months', href: '/founder?tab=cash', missing: 'Add the bank accounts and record the spending', fix: '/accounts?tab=bank' },
  { key: 'margin', group: 'money', label: 'Profit margin', unit: '%', better: 'higher', good: 15, watch: 5, about: 'What was left of the income in the last three full months, after expenses and salaries, also those that are not paid yet', href: '/dashboard/reports', missing: 'Record payments, expenses and salaries for a full month', fix: '/accounts?tab=overview' },
  { key: 'growth', group: 'money', label: 'Income growth', unit: '%', better: 'higher', good: 5, watch: -5, about: 'Income of the last three full months, compared with the three before', href: '/dashboard/reports', missing: 'Needs six months of payments', fix: '/dashboard/projects' },
  { key: 'overdue', group: 'money', label: 'Invoices that are late', unit: '%', better: 'lower', good: 10, watch: 30, about: 'Of the money clients still owe on invoices', href: '/accounts?tab=invoices', missing: 'No unpaid invoices right now' },
  { key: 'topClient', group: 'clients', label: 'Income from the biggest client', unit: '%', better: 'lower', good: 25, watch: 40, about: 'Over the last twelve months. If this client leaves, this much goes with them', href: '/founder?tab=clients', missing: 'Record what clients paid', fix: '/dashboard/projects' },
  { key: 'clientsWon', group: 'clients', label: 'Clients won', unit: 'clients', better: 'higher', good: null, about: 'In the last 90 days, compared with the 90 days before', href: '/bd?tab=month', missing: 'BD records clients under Leads', fix: '/bd?tab=leads' },
  { key: 'answered', group: 'clients', label: 'Proposals answered', unit: '%', better: 'higher', good: 10, watch: 5, about: 'Of the proposals sent in the last 30 days', href: '/bd?tab=month', missing: 'BD writes proposals in the daily log', fix: '/bd?tab=log' },
  { key: 'rating', group: 'clients', label: 'Client rating', unit: 'of 5', better: 'higher', good: 4.5, watch: 4, about: 'Given when clients accepted a project, over the last twelve months', href: '/delivery?tab=kpis', missing: 'Write down the rating when a project is accepted', fix: '/delivery?tab=projects' },
  { key: 'onTime', group: 'work', label: 'Projects delivered on time', unit: '%', better: 'higher', good: 85, watch: 70, about: 'Over the last twelve months, by the deadline', href: '/delivery?tab=kpis', missing: 'No project with a deadline was delivered yet', fix: '/delivery?tab=projects' },
  { key: 'lateNow', group: 'work', label: 'Running projects that are late or blocked', unit: '%', better: 'lower', good: 10, watch: 25, about: 'Of the projects that are being built right now', href: '/dashboard/projects', missing: 'No project is running', fix: '/dashboard/projects' },
  { key: 'utilisation', group: 'people', label: 'Time spent on projects', unit: '%', better: 'higher', good: 70, watch: 50, about: 'Last month, hours logged on projects compared with the hours at work', href: '/delivery?tab=workload', missing: 'Nobody logged time last month', fix: '/dashboard/pm?tab=time' },
  { key: 'left', group: 'people', label: 'People who left', unit: '%', better: 'lower', good: 5, watch: 15, about: 'In the last six months, compared with the size of the team', href: '/hr?tab=offboarding', missing: 'Add the employees', fix: '/hr?tab=employees' },
  { key: 'salariesOnTime', group: 'people', label: 'Salaries paid on time', unit: '%', better: 'higher', good: 100, watch: 90, about: 'Months of the last year that were paid by the payday', href: '/hr?tab=requests', missing: 'Needs a salary sheet that is marked as paid', fix: '/hr?tab=payroll' },
];
const GROUPS = { money: 'Money', clients: 'Clients', work: 'Work', people: 'People' };

const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const sum = (list, of) => list.reduce((s, x) => s + of(x), 0);
const mondayOf = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

const marginOf = (list) => percent(sum(list, (r) => r.profit), sum(list, (r) => r.income));
const growthOf = (now, before) => {
  // A comparison with months that have no payments says nothing.
  if (!before.every((r) => r.income) || !now.some((r) => r.income)) return null;
  return percent(sum(now, (r) => r.income) - sum(before, (r) => r.income), sum(before, (r) => r.income));
};

// { [key]: [value, before] }. A `before` that cannot be worked out again is null, and comes from the weekly copies.
async function measure(owner) {
  const today = todayKey();
  const members = await companyMembers(owner);
  const settings = await settingsFor(owner);
  const [results, accounts, delivery, { clients }, proposals, won, people, gone, projects] = await Promise.all([
    fullMonths(owner, previousMonths(9)),
    accountsFigures(owner, settings),
    deliveryFigures(owner, { user: { $in: members } }),
    clientsAndProjects(owner),
    Proposal.find({ owner, sentOn: { $gte: addDays(today, -59) } }).select('sentOn lead').lean(),
    Lead.find({ owner, status: 'won', closedOn: { $gte: addDays(today, -179), $lte: today } }).select('closedOn').lean(),
    Employee.countDocuments({ owner, status: 'active' }),
    Employee.find({ owner, status: { $ne: 'active' }, lastWorkingDay: { $gte: new Date(addMonths(today, -12)), $lte: new Date(`${today}T23:59:59Z`) } }).select('lastWorkingDay').lean(),
    Project.find({ user: { $in: members }, status: 'active', deliveryStage: { $nin: ['delivered', 'support'] } }).select('deadline healthStatus').lean(),
  ]);
  const [q1, q2, q3] = [results.slice(0, 3), results.slice(3, 6), results.slice(6, 9)];
  const month = addDays(today, -29);
  const answered = (list) => percent(list.filter((p) => p.lead).length, list.length);
  const quarter = addDays(today, -89);
  const anyLead = await Lead.exists({ owner });
  const half = addMonths(today, -6);
  const leftIn = (inside) => gone.filter((e) => inside(e.lastWorkingDay.toISOString().slice(0, 10))).length;
  const [recentLeft, earlierLeft] = [leftIn((d) => d >= half), leftIn((d) => d < half)];
  const inTrouble = projects.filter((p) => p.healthStatus === 'blocked' || (p.deadline && p.deadline.toISOString().slice(0, 10) < today));

  return {
    values: {
      runway: [accounts.values.runway[0], null],
      margin: [marginOf(q1), marginOf(q2)],
      growth: [growthOf(q1, q2), growthOf(q2, q3)],
      overdue: [accounts.values.overdue[0], null],
      topClient: [clients[0]?.income ? clients[0].share : null, null],
      clientsWon: anyLead ? [won.filter((l) => l.closedOn >= quarter).length, won.filter((l) => l.closedOn < quarter).length] : [null, null],
      answered: [answered(proposals.filter((p) => p.sentOn >= month)), answered(proposals.filter((p) => p.sentOn < month))],
      rating: [delivery.values.clientRating[0], null],
      onTime: [delivery.values.projectsOnTime[0], null],
      lateNow: [percent(inTrouble.length, projects.length), null],
      utilisation: [delivery.values.utilisation[0], null],
      left: people ? [percent(recentLeft, people + recentLeft), percent(earlierLeft, people + recentLeft + earlierLeft)] : [null, null],
      salariesOnTime: [accounts.values.salariesOnTime[0], null],
    },
    names: { topClient: clients[0]?.client || null },
    results: results.map(({ month: m, income, expenses, payroll, profit, salaries }) => ({ month: m, income, expenses, payroll, profit, salaries })),
  };
}

function judge(signal, value, before, good) {
  if (value === null) return 'unknown';
  if (good === null) {
    // Without a number to reach, it is compared with the period before.
    if (value >= Math.max(before || 0, 1)) return 'good';
    return value >= (before || 0) * 0.5 && value > 0 ? 'watch' : 'bad';
  }
  const higher = signal.better === 'higher';
  if (higher ? value >= good : value <= good) return 'good';
  // The distance between good and bad stays the same when somebody moves the target.
  const room = signal.watch === undefined ? Math.abs(good) * 0.4 : Math.abs(signal.good - signal.watch);
  return (higher ? value >= good - room : value <= good + room) ? 'watch' : 'bad';
}

const trendOf = (signal, value, before) => {
  if (value === null || before === null || value === before) return value === null || before === null ? null : 'same';
  return (value > before) === (signal.better === 'higher') ? 'better' : 'worse';
};

async function health(owner) {
  const today = todayKey();
  const [found, setting, old] = await Promise.all([
    measure(owner),
    FounderSetting.findOne({ owner }).lean(),
    CompanySnapshot.findOne({ owner, week: { $lte: addDays(mondayOf(today), -28) } }).sort('-week').lean(),
  ]);
  const signals = SIGNALS.map(({ watch, missing, fix, ...s }) => {
    const [value, measured] = found.values[s.key];
    const kept = measured === null ? old?.values?.[s.key] ?? null : null;
    const before = measured ?? kept;
    const target = setting?.targets?.[s.key] ?? s.good;
    return { ...s, standard: s.good, good: undefined, groupLabel: GROUPS[s.group], name: found.names[s.key] || null, value, before, beforeOn: kept !== null ? old.week : null, target, state: judge({ ...s, watch }, value, before, target), trend: trendOf(s, value, before), ...(value === null && { missing, fix }) };
  });
  const count = (state) => signals.filter((s) => s.state === state).length;
  return { today, signals, counts: { good: count('good'), watch: count('watch'), bad: count('bad'), unknown: count('unknown') }, months: found.results };
}

// One copy a week, so that in a month there is something to compare with.
async function keepCopy(owner) {
  const week = mondayOf(todayKey());
  if (await CompanySnapshot.exists({ owner, week })) return;
  const { values } = await measure(owner);
  await CompanySnapshot.updateOne({ owner, week }, { $setOnInsert: { values: Object.fromEntries(Object.entries(values).map(([k, [value]]) => [k, value])) } }, { upsert: true });
}

module.exports = { SIGNALS, health, keepCopy, mondayOf };
