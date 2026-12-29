// What a designation may open in the Development department. The frontend keeps the same keys (lib/designations.js).
const { FULL_ACCESS_ROLES } = require('../roles');

const AREAS = ['reviews', 'bugs', 'testing', 'releases', 'notes'];
// For bugs, `view` still lets someone report one and test a fix again; `full` lets them fix bugs too.
const LEVELS = ['none', 'view', 'full'];

const all = (level) => Object.fromEntries(AREAS.map((a) => [a, level]));
const RUNS_PROJECTS = [...FULL_ACCESS_ROLES, 'admin', 'project_manager'];

// Developers without a designation keep everything they had before designations existed.
function accessOf(role, designation) {
  if (RUNS_PROJECTS.includes(role)) return all('full');
  if (role !== 'developer') return all('none');
  return designation?.role === 'developer' ? Object.fromEntries(AREAS.map((a) => [a, designation.access?.[a] || 'none'])) : all('full');
}
const reaches = (access, area, level) => LEVELS.indexOf(access?.[area]) >= LEVELS.indexOf(level);

module.exports = { AREAS, LEVELS, accessOf, all, reaches };
