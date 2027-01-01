// A list as rows of text and numbers. The page turns them into an Excel file or a CSV.
const { addDays, companyTimeToDate, isDateKey } = require('../calendar');
const { fail } = require('../hr/access');
const { show } = require('./cells');
const { namesFor } = require('./names');
const { columnsFor } = require('./sets');

const MOST_ROWS = 50000;
const ID = 'ERP ID';
// Only what goes into the file is read from the database, so a password or a secret never comes near it.
const fieldsOf = (columns) => [...new Set(columns.flatMap((c) => (c.path.startsWith('draft.') ? ['draft', 'current'] : [c.path.split('.')[0]])))].join(' ');

function readDays({ from, to }) {
  for (const day of [from, to]) if (day && !isDateKey(day)) throw fail(400, 'Choose a date.');
  if (from && to && from > to) throw fail(400, 'The last day is before the first.');
  return { from: from || '', to: to || '' };
}

function daysFilter(set, { from, to }) {
  if (!set.days || (!from && !to)) return {};
  const type = set.model.schema.path(set.days);
  const range = {};
  if (type.instance === 'Date') {
    // A date is kept as midnight UTC, and a moment in time belongs to the day it is in the company.
    const moment = ['createdAt', 'time', 'start', 'at'].includes(set.days);
    const start = (day) => (moment ? companyTimeToDate(`${day}T00:00:00`) : new Date(`${day}T00:00:00.000Z`));
    if (from) range.$gte = start(from);
    if (to) range.$lt = start(addDays(to, 1));
  } else {
    const key = (day) => (set.days === 'month' ? day.slice(0, 7) : day);
    if (from) range.$gte = key(from);
    if (to) range.$lte = key(to);
  }
  return { [set.days]: range };
}

const filterFor = async (req, set, days) => ({ $and: [await set.scope(req), daysFilter(set, days)] });
const countRows = async (req, set, days = {}) => set.model.countDocuments(await filterFor(req, set, days));

async function exportTable(req, set, days = {}, limit = 0) {
  const columns = columnsFor(set, req.user);
  const filter = await filterFor(req, set, days);
  if (!limit && (await set.model.countDocuments(filter)) > MOST_ROWS) throw fail(400, `This is more than ${MOST_ROWS.toLocaleString('en')} rows. Choose fewer days.`);
  const query = set.model.find(filter).select(fieldsOf(columns)).sort({ [set.days || 'createdAt']: 1, _id: 1 }).limit(limit);
  if (set.populate) query.populate(set.populate);
  const [docs, names] = await Promise.all([query.lean(), namesFor(req, columns)]);
  return {
    label: set.label,
    columns: [{ label: ID, kind: 'text' }, ...columns.map((c) => ({ label: c.label, kind: c.kind }))],
    rows: docs.map((doc) => [String(doc._id), ...columns.map((c) => show(c, c.get(doc), names.nameOf))]),
  };
}

module.exports = { ID, countRows, exportTable, readDays };
