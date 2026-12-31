// Everything the founder's pages show, as plain data, for whatever reads the company as a whole (the AI analysis).
// Clients and projects only appear by name in fields called `client`, `project` and `name`. Salaries are totals.
// Decisions that somebody kept to themselves are left out.
const Decision = require('../../models/Decision');
const { cashAhead } = require('./cash');
const { clientsAndProjects } = require('./clients');
const { goalsOf } = require('./goals');
const { health } = require('./health');
const { weekOf } = require('./week');

async function companyPicture(owner) {
  const [state, cash, clients, week, decisions] = await Promise.all([
    health(owner), cashAhead(owner), clientsAndProjects(owner), weekOf(owner),
    Decision.find({ owner, shared: true }).select('title why expected decidedOn lookBackOn result learned closedOn').sort('-decidedOn').limit(30).lean(),
  ]);
  const goals = await goalsOf(owner, { known: state });
  return {
    today: state.today,
    currency: 'PKR',
    usdToPkr: cash.rate,
    health: { counts: state.counts, signals: state.signals.map(({ key, groupLabel, label, unit, better, about, name, value, before, beforeOn, target, state: verdict, trend, missing }) => ({ key, group: groupLabel, label, unit, better, about, name, value, before, beforeOn, target, state: verdict, trend, missing })) },
    months: state.months, // newest first
    cash: {
      now: cash.start, normalMonth: cash.normal, months: cash.months, lowest: cash.lowest, emptyOn: cash.emptyOn,
      comingFromClients: cash.events.filter((e) => e.kind === 'client').map(({ day, name, client, amount, late }) => ({ day, project: name, client, amount, late })),
      withoutDate: cash.undated.map(({ project, client, amount }) => ({ project, client, amount })),
      gaps: cash.gaps.map((g) => g.text),
    },
    clients: clients.clients,
    projects: clients.projects.map(({ project, client, status, received, price, hours, used, done, state: verdict }) => ({ project, client, status, received, price, hours, used, done, state: verdict })),
    week: week.rows.map(({ key, label, unit, value, before }) => ({ key, label, unit, value, before })),
    goals: goals.goals.map(({ title, why, lead, unit, start, target, value, state: verdict, progress }) => ({ title, why, lead: lead?.name || null, unit, start, target, value, state: verdict, progress })),
    decisions: decisions.map(({ _id, ...d }) => d),
  };
}

module.exports = { companyPicture };
