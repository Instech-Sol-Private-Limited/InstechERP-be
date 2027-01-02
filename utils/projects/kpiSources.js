// KPIs of a person that the ERP can fill in by itself from their tasks and time (see measurePeople in metrics.js).
const SOURCES = [
  { key: 'tasksOnTime', name: 'Tasks handed in on time', unit: '%', better: 'higher', target: 90 },
  { key: 'firstTime', name: 'Tasks accepted the first time', unit: '%', better: 'higher', target: 80 },
  { key: 'hoursUsed', name: 'Hours used against estimates', unit: '%', better: 'lower', target: 110 },
  { key: 'tasksDone', name: 'Tasks finished', unit: 'tasks', better: 'higher', target: 10 },
  { key: 'hours', name: 'Hours logged on projects', unit: 'hours', better: 'higher', target: 120 },
  // From code reviews and bugs (see measureDevelopers in utils/development/metrics.js).
  { key: 'reviewsOnTime', name: 'Code reviews answered on time', unit: '%', better: 'higher', target: 90 },
  { key: 'reviewsDone', name: 'Code reviews done', unit: 'reviews', better: 'higher', target: 8 },
  { key: 'bugsFixed', name: 'Bugs fixed', unit: 'bugs', better: 'higher', target: 5 },
  // From the daily log and the leads (see measureBd in utils/bd/metrics.js).
  { key: 'proposalsSent', name: 'Proposals sent', unit: 'proposals', better: 'higher', target: 100 },
  { key: 'proposalsViewed', name: 'Proposals viewed by the client', unit: '%', better: 'higher', target: 30 },
  { key: 'proposalsAnswered', name: 'Proposals answered', unit: '%', better: 'higher', target: 10 },
  { key: 'peopleContacted', name: 'People contacted by the outreach team', unit: 'people', better: 'higher', target: 200 },
  { key: 'outreachAnswered', name: 'Outreach contacts who answered', unit: '%', better: 'higher', target: 5 },
  { key: 'clientsWon', name: 'Clients won', unit: 'clients', better: 'higher', target: 3 },
];
module.exports = { SOURCES, SOURCE_KEYS: SOURCES.map((s) => s.key) };
