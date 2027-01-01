// What happened in the ERP, for the Super Admin and the Operations Manager: who did what, every deleted record, and
// what the program itself reported. The logs can only be read, and a deleted record can be restored.
const express = require('express');
const mongoose = require('mongoose');
const ActivityLog = require('../models/ActivityLog');
const SystemLog = require('../models/SystemLog');
const { protect } = require('../middleware/auth');
const { addDays, companyTimeToDate, isDateKey } = require('../utils/calendar');
const { fail, finalSay, route } = require('../utils/hr/access');
const { rawOf } = require('../utils/records');
const { kindName, readEntries, readRecord } = require('../utils/records/reading');
const { companions, restore } = require('../utils/records/restoring');

const router = express.Router();
router.use(protect, finalSay);

const PAGE = 50;
const ACTIONS = ActivityLog.schema.path('action').enumValues;
const LEVELS = SystemLog.schema.path('level').enumValues;

// Entries without a company are those from before anybody was known, such as a wrong password.
const mayRead = (req) => ({ owner: { $in: [req.companyOwnerId, null] }, privateTo: { $in: [null, req.user._id] } });
const words = (value) => ({ $regex: String(value).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' });
const pageOf = (req) => Math.min(Math.max(Math.floor(Number(req.query.page)) || 1, 1), 10000);
function between({ from, to }) {
  const at = {};
  if (from) { if (!isDateKey(from)) throw fail(400, 'Choose a date.'); at.$gte = companyTimeToDate(`${from}T00:00:00`); }
  if (to) { if (!isDateKey(to)) throw fail(400, 'Choose a date.'); at.$lt = companyTimeToDate(`${addDays(to, 1)}T00:00:00`); }
  return Object.keys(at).length ? { at } : {};
}
async function pageFrom(model, filter, page) {
  const [rows, total] = await Promise.all([model.find(filter).sort('-at -_id').skip((page - 1) * PAGE).limit(PAGE).lean(), model.countDocuments(filter)]);
  return { rows, total, page, pages: Math.max(Math.ceil(total / PAGE), 1) };
}

router.get('/', route(async (req) => {
  const { action, by, kind, record, request, q } = req.query;
  const filter = { ...mayRead(req), ...between(req.query) };
  if (ACTIONS.includes(action)) filter.action = action;
  if (by === 'erp') Object.assign(filter, { by: null, action: filter.action || { $nin: ['sign_in_failed'] } });
  else if (mongoose.isValidObjectId(by)) filter.by = by;
  if (mongoose.modelNames().includes(kind)) filter.model = kind;
  if (mongoose.isValidObjectId(record)) filter['items.record'] = new mongoose.Types.ObjectId(String(record));
  if (request) filter.request = String(request);
  if (q?.trim()) filter['items.label'] = words(q);
  const { rows, ...more } = await pageFrom(ActivityLog, filter, pageOf(req));
  return { entries: await readEntries(rows), ...more };
}));

// What can be chosen above the list.
router.get('/choices', route(async (req) => {
  const [people, models] = await Promise.all([
    rawOf('User').find({ $or: [{ _id: req.companyOwnerId }, { companyOwner: req.companyOwnerId }] }, { projection: { name: 1, isDeleted: 1 } }).sort({ name: 1 }).toArray(),
    ActivityLog.distinct('model', mayRead(req)),
  ]);
  return {
    people: people.map((p) => ({ _id: p._id, name: p.isDeleted ? `${p.name} (deleted)` : p.name })),
    kinds: models.filter(Boolean).map((model) => ({ model, name: kindName(model) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}));

// One deleted record. Only what the log says was deleted, in this company and for this reader, opens.
async function findDeleted(req) {
  const { model, id } = req.params;
  const gone = () => fail(404, 'This record is not among the deleted ones.');
  if (!mongoose.modelNames().includes(model) || !mongoose.isValidObjectId(id)) throw gone();
  const _id = new mongoose.Types.ObjectId(id);
  if (!(await ActivityLog.exists({ ...mayRead(req), action: 'deleted', model, 'items.record': _id }))) throw gone();
  const doc = await rawOf(model).findOne({ _id, isDeleted: true });
  if (!doc) throw gone();
  return { model, doc };
}

router.get('/deleted/:model/:id', route(async (req) => {
  const { model, doc } = await findDeleted(req);
  const [record, along] = await Promise.all([readRecord(model, doc), companions(mayRead(req), model, doc._id)]);
  return { ...record, along };
}));

router.post('/deleted/:model/:id/restore', route(async (req) => {
  const { model, doc } = await findDeleted(req);
  return restore({ owner: req.companyOwnerId, user: req.user, mayRead: mayRead(req), model, _id: doc._id });
}));

router.get('/system', route(async (req) => {
  const { level, request, q } = req.query;
  const filter = { ...between(req.query) };
  if (level === 'problems') filter.level = { $ne: 'Information' };
  else if (LEVELS.includes(level)) filter.level = level;
  if (request) filter.request = String(request);
  if (q?.trim()) filter.message = words(q);
  const { rows, ...more } = await pageFrom(SystemLog, filter, pageOf(req));
  return { events: rows.map(({ _id, at, level: l, message, error, values, request: r }) => ({ _id, at, level: l, message, error, values, request: r })), ...more };
}));

module.exports = router;
