// Writes the activity log: who added, changed or deleted which record, and what was in it before.
const mongoose = require('mongoose');
const { context } = require('../logs/context');

// Written by the ERP all day long. What is added or changed there is no activity of anybody; deleting and restoring still are.
const QUIET = ['Notification', 'Punch', 'MailLog', 'AiUse', 'AutomationRun', 'CompanySnapshot', 'AvatarMonth', 'NewsRead'];
// Anonymous surveys: the log never holds who answered or what was answered, not even when it is deleted (utils/hr/surveys.js).
const SEALED = ['SurveyTurnout', 'SurveyTally'];
const LOGS = ['ActivityLog', 'SystemLog'];
// Changes along with everything, or several times a minute.
const SKIP = ['_id', '__v', 'createdAt', 'updatedAt', 'isDeleted', 'deletedAt', 'deletedBy', 'deletedKey', 'deletion'];
const SKIP_IN = {
  AttendanceDevice: ['lastSeenAt', 'lastPunchAt', 'syncedUntil'], Automation: ['runCount', 'lastRunAt', 'lastDay', 'failToldOn'], Repeat: ['last', 'turn', 'startOn', 'lastDay'], ProjectTask: ['rank'],
  // Worked out from its payments, hours and people, which are in the log themselves.
  Project: ['lastActivityAt', 'taskUpdateCount', 'activeResourceCount', 'operationalHours', 'totalEarnedUSD', 'totalEarnedPKR', 'netEarnedUSD', 'netEarnedPKR'],
  User: ['session'], DataRequest: ['content'],
};
const ITEMS = 100; // records in one entry
const LONG = 4000;

const HIDDEN = '(hidden)';
const SECRET = /password|passcode|secret|token|twostep|codes$|keyhash|apikey|hostingerkey|credential|\botp\b/i;
const follows = (model) => !LOGS.includes(model.modelName) && !SEALED.includes(model.modelName) && !QUIET.includes(model.modelName);

const isPlain = (v) => !!v && typeof v === 'object' && !v._bsontype && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v) && !(v instanceof mongoose.Types.ObjectId);
const textOf = (v) => JSON.stringify(v, (key, value) => (value === undefined ? null : value)) ?? 'null';
const nothing = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || (isPlain(v) && !Object.keys(v).length);
const same = (a, b) => (nothing(a) && nothing(b)) || textOf(a) === textOf(b);

// Secrets and files stay out of the log, wherever they are in a record.
function clean(value, key = '', schema = null) {
  if (nothing(value)) return null;
  if ((SECRET.test(key) && typeof value !== 'boolean' && typeof value !== 'number' && !(value instanceof Date)) || schema?.path(key)?.options?.select === false) return HIDDEN;
  if (Buffer.isBuffer(value) || value._bsontype === 'Binary') return '(file)';
  if (typeof value === 'string') return value.startsWith('data:') ? '(picture)' : value.length > LONG ? `${value.slice(0, LONG)}…` : value;
  if (Array.isArray(value)) return value.map((v) => clean(v, key));
  if (isPlain(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, nothing(v) ? v ?? null : clean(v, k)]));
  return value;
}

const keyed = (list) => list.length > 0 && list.every((v) => isPlain(v) && v._id);

// `ids` says which records inside the record it is about, from the outside in.
// [{ path, ids, kind: 'set' | 'added' | 'removed', before, after }]. Only what is different.
function differences(before, after, { schema, skip = [], path = '', name = '', ids = [] } = {}) {
  const changes = [];
  for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (skip.includes(key) || (path && key === '_id')) continue;
    const [old, now] = [before?.[key], after?.[key]];
    if (same(old, now)) continue;
    const at = path ? `${path}.${key}` : key;
    const shown = (v) => clean(v, key, path ? null : schema);
    const more = { ...(name && { name }), ...(ids.length && { ids }) };
    if (shown(old) === HIDDEN || shown(now) === HIDDEN) changes.push({ path: at, kind: 'set', before: nothing(old) ? null : HIDDEN, after: nothing(now) ? null : HIDDEN, ...more });
    else if (isPlain(old) && isPlain(now)) changes.push(...differences(old, now, { path: at, name, ids }));
    else if (Array.isArray(old) && Array.isArray(now) && (keyed(old) || keyed(now)) && [old, now].every((l) => !l.length || keyed(l))) {
      const was = new Map(old.map((v) => [String(v._id), v]));
      const is = new Map(now.map((v) => [String(v._id), v]));
      for (const [id, v] of was) if (!is.has(id)) changes.push({ path: at, kind: 'removed', before: shown(v), after: null, ...more });
      for (const [id, v] of is) {
        if (!was.has(id)) changes.push({ path: at, kind: 'added', before: null, after: shown(v), ...more });
        else changes.push(...differences(was.get(id), v, { path: at, name: labelOf(v), ids: [...ids, v._id] }));
      }
    } else if (Array.isArray(old) && Array.isArray(now)) {
      const [was, is] = [new Set(old.map(textOf)), new Set(now.map(textOf))];
      const gone = old.filter((v) => !is.has(textOf(v)));
      const fresh = now.filter((v) => !was.has(textOf(v)));
      if (gone.length) changes.push({ path: at, kind: 'removed', before: shown(gone), after: null, ...more });
      if (fresh.length) changes.push({ path: at, kind: 'added', before: null, after: shown(fresh), ...more });
      if (!gone.length && !fresh.length) changes.push({ path: at, kind: 'set', before: shown(old), after: shown(now), ...more });
    } else changes.push({ path: at, kind: 'set', before: shown(old), after: shown(now), ...more });
  }
  return changes;
}

// What somebody would call a record. What it belongs to is kept next to it, and gets its name when the log is read.
const NAMES = ['employeeName', 'name', 'title', 'clientName', 'number', 'version', 'subject', 'address', 'lender', 'label', 'summary', 'jobTitle', 'email', 'text', 'month', 'day'];
const nameIn = (doc) => NAMES.map((k) => doc[k]).find((v) => ['string', 'number'].includes(typeof v) && v !== '') ?? '';
function labelOf(doc) {
  const label = String(nameIn(doc) || doc.current?.title || doc.draft?.title || '').slice(0, 120);
  const day = doc.date || doc.day || doc.month || doc.paidOn || doc.fromDate || doc.startDate;
  const when = day instanceof Date ? day.toISOString().slice(0, 10) : typeof day === 'string' ? day.slice(0, 10) : '';
  return [label, when !== label && !doc.employeeName && !doc.name ? when : ''].filter(Boolean).join(', ');
}
const OWNERS = [['employee', 'Employee'], ['project', 'Project'], ['person', 'Employee'], ['user', 'User'], ['lead', 'Lead'], ['mailbox', 'Mailbox'], ['document', 'OfficeDocument']];
function aboutOf(name, doc) {
  const [key, model] = OWNERS.find(([k]) => !(name === 'Project' && k === 'user') && doc[k]?._bsontype === 'ObjectId') || [];
  return key ? { model, id: doc[key] } : null;
}

// Some things only their writer may read, and the log does not get around that.
function privateTo(name, doc) {
  if (name === 'Decision' && !doc.shared) return doc.by || null;
  if (name === 'MailTemplate' && doc.audience === 'me') return doc.createdBy || null;
  return null;
}
const companyOf = (user) => (user.role === 'superadmin' ? user._id : user.companyOwner || user.createdBy || user._id);
async function ownerOf(name, doc) {
  if (name === 'User') return companyOf(doc);
  if (doc.owner || !['Project', 'Payment'].includes(name) || !doc.user) return doc.owner || null;
  // These only know who added them, which can be anybody in the company.
  if (context().owner) return context().owner;
  const user = await mongoose.connection.db.collection('users').findOne({ _id: doc.user }, { projection: { role: 1, companyOwner: 1, createdBy: 1 } });
  return user ? companyOf(user) : doc.user;
}

const COLLECTION = 'activitylogs';
// The log never stops the work it writes about. What could not be written is in the system log.
async function save(entries) {
  const { id, user, owner, ip, script } = context();
  const common = { at: new Date(), by: user?._id || null, byName: user?.name || script || '', request: id || null, ip: ip || '', isDeleted: false };
  try {
    await mongoose.connection.db.collection(COLLECTION).insertMany(entries.map((entry) => ({ ...common, model: '', count: 1, items: [], privateTo: null, ...entry, owner: entry.owner || owner || null })));
  } catch (err) { console.error('Activity log:', err); }
}

// pairs: [[record before, record after], ...]
async function noteChanges(model, action, pairs) {
  const name = model.modelName;
  if (LOGS.includes(name) || SEALED.includes(name) || (!['deleted', 'restored'].includes(action) && !follows(model)) || !pairs.length) return;
  const skip = [...SKIP, ...(SKIP_IN[name] || [])];
  const groups = new Map(); // by company and reader
  try {
    for (const [before, after] of pairs) {
      const doc = after || before;
      const changes = before && after ? differences(before, after, { schema: model.schema, skip }) : [];
      if (before && after && !changes.length) continue;
      const reader = privateTo(name, doc);
      const owner = await ownerOf(name, doc); // eslint-disable-line no-await-in-loop
      const key = `${owner}|${reader}`;
      if (!groups.has(key)) groups.set(key, { owner, privateTo: reader, items: [] });
      groups.get(key).items.push({ record: doc._id, label: labelOf(doc), about: aboutOf(name, doc), changes });
    }
  } catch (err) {
    console.error('Activity log:', err);
    return;
  }
  const entries = [];
  for (const { items, ...group } of groups.values()) {
    for (let i = 0; i < items.length; i += ITEMS) {
      const part = items.slice(i, i + ITEMS);
      entries.push({ action, model: name, ...group, count: part.length, items: part });
    }
  }
  if (entries.length) await save(entries);
}
noteChanges.follows = follows;

// What is not a change of a record, such as a sign-in.
const noteEvent = (action, { user, label = '', ...more } = {}) => save([{ action, ...(user && { by: user._id, byName: user.name, owner: companyOf(user) }), items: label ? [{ record: null, label: String(label).slice(0, 120), about: null, changes: [] }] : [], ...more }]);

module.exports = { HIDDEN, SKIP, clean, labelOf, noteChanges, noteEvent, same };
