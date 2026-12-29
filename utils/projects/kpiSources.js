// KPIs of a person that the ERP can fill in by itself from their tasks and time (see measurePeople in metrics.js).
const SOURCES = [
  { key: 'tasksOnTime', name: 'Tasks handed in on time', unit: '%', better: 'higher', target: 90 },
  { key: 'firstTime', name: 'Tasks accepted the first time', unit: '%', better: 'higher', target: 80 },
  { key: 'hoursUsed', name: 'Hours used against estimates', unit: '%', better: 'lower', target: 110 },
  { key: 'tasksDone', name: 'Tasks finished', unit: 'tasks', better: 'higher', target: 10 },
  { key: 'hours', name: 'Hours logged on projects', unit: 'hours', better: 'higher', target: 120 },
];
module.exports = { SOURCES, SOURCE_KEYS: SOURCES.map((s) => s.key) };
