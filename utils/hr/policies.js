const { addDays, todayKey } = require('../calendar');

const plain = (text) => String(text || '').trim().toLowerCase();

// No departments = everyone.
const isFor = (content, employee) => !content.departments?.length || content.departments.some((d) => plain(d) === plain(employee.department));
const audienceOf = (content, employees) => employees.filter((e) => isFor(content, e));

// People who joined after it was published get the same number of days from their first day.
function confirmBy(content, employee) {
  const published = todayKey(new Date(content.publishedAt));
  const joined = employee.dateOfJoining ? new Date(employee.dateOfJoining).toISOString().slice(0, 10) : published;
  return addDays(joined > published ? joined : published, content.confirmWithinDays || 7);
}

module.exports = { isFor, audienceOf, confirmBy };
