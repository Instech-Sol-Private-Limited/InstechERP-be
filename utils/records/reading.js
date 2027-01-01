// Turns the activity log and deleted records into words: names instead of ids, and the names of fields.
const mongoose = require('mongoose');
const { localClock } = require('../calendar');
const { rawOf } = require('.');
const { SKIP, clean, labelOf } = require('./activity');
const { fieldName, kindName, words } = require('./names');

const isId = (v) => v?._bsontype === 'ObjectId' || v instanceof mongoose.Types.ObjectId;
const known = (name) => mongoose.modelNames().includes(name);

// The field of a model at a path, through lists and records inside records.
function typeAt(model, path) {
  if (!known(model)) return null;
  let schema = mongoose.model(model).schema;
  let type = null;
  let rest = '';
  for (const key of path.split('.')) {
    rest = rest ? `${rest}.${key}` : key;
    type = schema?.path(rest) || null;
    if (type?.schema) { schema = type.schema; rest = ''; }
  }
  return type;
}
const itemOf = (type) => type?.embeddedSchemaType || type?.caster || null;
const refAt = (model, path) => { const type = typeAt(model, path); return type?.options?.ref || itemOf(type)?.options?.ref || null; };
const choicesAt = (model, path) => { const type = typeAt(model, path); return (type?.enumValues?.length && type.enumValues) || (itemOf(type)?.enumValues?.length && itemOf(type).enumValues) || null; };

// Every id in a value, with the model it points to.
function idsIn(model, path, value, found) {
  if (isId(value)) { const ref = refAt(model, path); if (ref && known(ref)) found.push([ref, value]); }
  else if (Array.isArray(value)) value.forEach((v) => idsIn(model, path, v, found));
  else if (value && typeof value === 'object' && !(value instanceof Date)) for (const [k, v] of Object.entries(value)) if (k !== '_id') idsIn(model, `${path}.${k}`, v, found);
}

// Deleted records keep their name here.
async function loadNames(pairs) {
  const wanted = new Map();
  for (const [model, id] of pairs) wanted.set(model, (wanted.get(model) || new Map()).set(String(id), id));
  const names = new Map();
  await Promise.all([...wanted].map(async ([model, ids]) => {
    const docs = await rawOf(model).find({ _id: { $in: [...ids.values()] } }, { projection: { file: 0, image: 0, content: 0 } }).toArray();
    for (const doc of docs) names.set(String(doc._id), `${labelOf(doc) || kindName(model)}${doc.isDeleted ? ' (deleted)' : ''}`);
  }));
  return (id) => names.get(String(id)) || '';
}

const showDate = (date) => { const text = localClock(date).toISOString(); return date.toISOString().endsWith('T00:00:00.000Z') ? date.toISOString().slice(0, 10) : text.slice(0, 16).replace('T', ' '); };
function textOf(model, path, value, nameOf) {
  if (value === null || value === undefined || value === '') return '';
  if (isId(value)) return nameOf(value) || 'A record that is not there';
  if (value instanceof Date) return showDate(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map((v) => textOf(model, path, v, nameOf)).filter(Boolean).join(value.some((v) => v && typeof v === 'object' && !isId(v)) ? '\n' : ', ');
  if (typeof value === 'object') return Object.entries(value).filter(([k]) => k !== '_id').map(([k, v]) => [fieldName(k), textOf(model, `${path}.${k}`, v, nameOf)]).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ');
  return choicesAt(model, path)?.includes(value) ? words(value) : String(value);
}

// Which deleted records are still deleted, were restored, or are gone because the ERP was emptied.
async function statesOf(entries) {
  const states = new Map();
  await Promise.all([...new Set(entries.map((e) => e.model))].filter(known).map(async (model) => {
    const ids = entries.filter((e) => e.model === model).flatMap((e) => e.items.map((i) => i.record));
    for (const doc of await rawOf(model).find({ _id: { $in: ids } }, { projection: { isDeleted: 1 } }).toArray()) states.set(String(doc._id), doc.isDeleted ? 'deleted' : 'restored');
  }));
  return (id) => states.get(String(id)) || 'gone';
}

async function readEntries(entries) {
  const pairs = [];
  for (const entry of entries) {
    for (const item of entry.items) {
      if (item.about && known(item.about.model)) pairs.push([item.about.model, item.about.id]);
      for (const c of item.changes || []) { idsIn(entry.model, c.path, c.before, pairs); idsIn(entry.model, c.path, c.after, pairs); }
    }
  }
  const [nameOf, stateOf] = await Promise.all([loadNames(pairs), statesOf(entries.filter((e) => e.action === 'deleted'))]);
  return entries.map(({ _id, at, by, byName, action, model, count, items, request, ip }) => ({
    _id, at, by, byName, action, model, kind: model ? kindName(model) : '', count, request, ip,
    items: items.map((item) => ({
      record: item.record, label: item.label, ...(action === 'deleted' && { state: stateOf(item.record) }), about: item.about && !nameOf(item.about.id).startsWith(item.label || '-') ? nameOf(item.about.id) : '',
      changes: (item.changes || []).map((c) => ({ field: `${fieldName(c.path)}${c.name ? ` (${c.name})` : ''}`, kind: c.kind, before: textOf(model, c.path, c.before, nameOf), after: textOf(model, c.path, c.after, nameOf) })),
    })),
  }));
}

// All that was in a deleted record, field by field.
async function readRecord(model, doc) {
  const { schema } = mongoose.model(model);
  const fields = Object.entries(doc).filter(([key, value]) => !SKIP.includes(key) && !['owner', 'session'].includes(key) && value !== null && value !== '').map(([key, value]) => [key, clean(value, key, schema)]);
  const pairs = doc.deletedBy ? [['User', doc.deletedBy]] : [];
  for (const [key, value] of fields) idsIn(model, key, value, pairs);
  const nameOf = await loadNames(pairs);
  return {
    kind: kindName(model), label: labelOf(doc), createdAt: doc.createdAt || null, deletedAt: doc.deletedAt, deletedBy: doc.deletedBy ? nameOf(doc.deletedBy) : '',
    fields: fields.map(([key, value]) => ({ field: fieldName(key), text: textOf(model, key, value, nameOf) })).filter((f) => f.text),
  };
}

module.exports = { kindName, readEntries, readRecord };
