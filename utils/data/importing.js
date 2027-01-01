// Brings a file into a list. A row with an ERP ID changes that record, every other row is added, unless it is already
// there. Empty cells change nothing. Each row is checked like a form would be, and one that is wrong is left out and named.
const mongoose = require('mongoose');
const { fail } = require('../hr/access');
const { hidesPassword } = require('../projects/access');
const { empty, plain, read, show, wrong } = require('./cells');
const { ID } = require('./exporting');
const { namesFor } = require('./names');
const { at, columnsFor } = require('./sets');

const MOST_ROWS = 5000;
const SHOWN = 300; // rows in the preview
const isId = (text) => /^[0-9a-f]{24}$/i.test(text);
const blank = (cell) => empty(cell) || String(cell).trim() === '';
const normal = (value) => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'object' ? String(value._id || value) : plain(value);
};
const messageOf = (err) => (err.name === 'ValidationError' ? Object.values(err.errors)[0]?.message || err.message : err.message);
// Errors written for the reader belong to a row. Anything else is a fault in the ERP.
const isRowError = (err) => err.cell || (err.status >= 400 && err.status < 500) || ['ValidationError', 'CastError', 'StrictModeError'].includes(err.name) || err.code === 11000;
const textOf = (err) => (err.code === 11000 ? 'A record with these details already exists' : err.name === 'CastError' ? `"${String(err.value).slice(0, 40)}" does not fit in ${err.path}` : messageOf(err)).replace(/\.$/, '');
// The models speak of their fields, the file of its columns.
const inColumns = (text, columns) => text.replace(/^Path `([^`]+)` is required$/, (all, path) => `Write ${columns.find((c) => c.path === path)?.label || path}`).replace(/(?:Path )?`([^`]+)`/g, (all, path) => `"${columns.find((c) => c.path === path)?.label || path}"`);

function readTable({ headers, rows }) {
  if (!Array.isArray(headers) || !Array.isArray(rows) || headers.length > 200 || rows.some((r) => !Array.isArray(r) || r.length > 200)) throw fail(400, 'This file was not understood.');
  const cell = (c) => c === null || c === undefined || ['string', 'number', 'boolean'].includes(typeof c);
  if (![headers, ...rows].every((r) => r.every(cell))) throw fail(400, 'This file was not understood.');
  const filled = rows.map((cells, i) => ({ cells, row: i + 2 })).filter(({ cells }) => cells.some((c) => !blank(c)));
  if (!filled.length) throw fail(400, 'There are no rows in this file.');
  if (filled.length > MOST_ROWS) throw fail(400, `One file can hold ${MOST_ROWS.toLocaleString('en')} rows. Split it into more files.`);
  return { headers: headers.map((h) => String(h ?? '').trim()), rows: filled };
}

function matchHeaders(headers, columns) {
  const wanted = (h) => plain(h.replace(/\*$/, ''));
  const used = new Map();
  const ignored = [];
  let idAt = -1;
  headers.forEach((header, i) => {
    if (!header) return;
    if (wanted(header) === plain(ID)) { idAt = i; return; }
    const column = columns.find((c) => plain(c.label) === wanted(header) || c.path.toLowerCase() === header.toLowerCase());
    if (!column || column.read) { ignored.push(header); return; }
    if (used.has(column)) throw fail(400, `The column "${column.label}" is in the file twice.`);
    used.set(column, i);
  });
  if (!used.size) throw fail(400, 'None of the columns in this file belong to this list. Download the empty file to see how they are called.');
  // The project comes first, because tasks and milestones are looked for on it.
  const given = [...used].map(([column, i]) => ({ column, i })).sort((a, b) => (b.column.path === 'project') - (a.column.path === 'project'));
  return { given, idAt, ignored };
}

// What is there already, to find the same record again when a row has no id.
async function known(req, set) {
  const fields = [...new Set(set.same.map((p) => p.split('.')[0]))].join(' ');
  const query = set.model.find(await set.scope(req));
  if (!set.differ) query.select(fields);
  if (set.populate) query.populate(set.populate);
  const groups = new Map();
  for (const doc of await query.lean()) {
    const key = set.same.map((p) => normal(at(doc, p))).join('|');
    groups.set(key, [...(groups.get(key) || []), doc]);
  }
  return groups;
}

// With `save` the rows are saved as they are checked, so a row also sees the ones before it.
async function importTable(req, set, table, { save = false } = {}) {
  const { headers, rows } = readTable(table);
  const columns = columnsFor(set, req.user);
  const { given, idAt, ignored } = matchHeaders(headers, columns);
  const [names, groups] = await Promise.all([namesFor(req, columns), known(req, set)]);
  const ids = idAt < 0 ? [] : rows.map(({ cells }) => String(cells[idAt] ?? '').trim()).filter(isId);
  const scope = await set.scope(req);
  const load = (wanted) => { const query = set.model.find({ $and: [scope, { _id: { $in: wanted } }] }); if (set.populate) query.populate(set.populate); return query; };
  const byId = new Map((ids.length ? await load(ids) : []).map((d) => [String(d._id), d]));
  const elsewhere = new Set((ids.length ? await set.model.find({ _id: { $in: ids.filter((id) => !byId.has(id.toLowerCase())) } }).distinct('_id') : []).map(String));
  const keyOf = (doc, outside) => set.same.map((p) => normal(p in outside ? outside[p] : at(doc, p))).join('|');

  // Records named by their id are not free to match another row.
  const taken = new Set(byId.keys());
  const uniques = Object.fromEntries((set.unique || []).map((p) => [p, new Map()]));
  for (const p of set.unique || []) for (const d of await set.model.find({ owner: req.companyOwnerId, [p]: { $nin: ['', null] } }).select(p).lean()) uniques[p].set(normal(at(d, p)), String(d._id));

  const done = { added: 0, changed: 0, skipped: 0, problems: [] };
  const shown = [];
  const saved = [];

  async function one({ cells, row }) {
    const label = () => set.same.map((p) => given.find(({ column }) => column.path === p)).filter(Boolean).map(({ i }) => String(cells[i] ?? '').trim()).filter(Boolean).slice(0, 3).join(', ').slice(0, 120);
    try {
      const idText = idAt < 0 ? '' : String(cells[idAt] ?? '').trim().toLowerCase();
      if (idText && !isId(idText)) throw wrong('The ERP ID is not complete. Leave it empty for a new row');
      if (elsewhere.has(idText)) throw wrong('This ERP ID belongs to a record you cannot change');

      let doc = byId.get(idText);
      let isNew = !doc;
      if (doc?.$seen) throw wrong('This ERP ID is in the file twice');
      const outside = {};
      const values = new Map();
      const projectOf = () => (isNew ? values.get('project') : doc.project);
      const value = (column, cell) => {
        try { return read(column, cell, (model, text) => names.find(model, text, projectOf())); } catch (err) { if (isRowError(err)) err.message = `${column.label}: ${err.message}`; throw err; }
      };
      if (isNew) {
        for (const { column, i } of given) if (!blank(cells[i])) values.set(column.path, value(column, cells[i]));
        doc = new set.model({ ...(await set.start?.(req)), owner: req.companyOwnerId, ...(idText && { _id: idText }) });
        for (const { column } of given) {
          if (!values.has(column.path)) continue;
          if (column.outside) outside[column.path] = values.get(column.path);
          else doc.set(column.path, values.get(column.path));
        }
        set.early?.(doc, names);
        // The same record may be there without its id in the file.
        const key = keyOf(doc, outside);
        const like = (groups.get(key) || []).filter((d) => !set.differ?.(d, doc));
        const match = like.find((d) => !taken.has(String(d._id)));
        if (match) {
          if (set.repeat) taken.add(String(match._id));
          if (!set.upsert || match.fresh) { done.skipped += 1; return; }
          [doc] = await load([match._id]);
          isNew = false;
        } else if (like.length && !set.repeat) { done.skipped += 1; return; } else {
          groups.set(key, [...(groups.get(key) || []), { ...doc.toObject(), fresh: true }]);
          if (set.repeat) taken.add(String(doc._id));
        }
      }
      doc.$seen = true;

      const before = isNew ? null : doc.toObject();
      // Whoever approves it sees what is in a new row too.
      const changes = isNew && !save && shown.length < SHOWN ? given.filter(({ column }) => values.has(column.path)).map(({ column }) => ({ label: column.label, from: '', to: String(show(column, values.get(column.path), names.nameOf)).slice(0, 200) })) : [];
      if (!isNew) {
        for (const { column, i } of given) {
          if (blank(cells[i])) continue;
          const now = show(column, column.get(before), names.nameOf);
          const text = (v) => String(v).trim().replace(/\r\n/g, '\n');
          if (text(now) === text(cells[i])) continue;
          const next = value(column, cells[i]);
          const then = show(column, next, names.nameOf);
          if (text(now) === text(then)) continue;
          if (set.changes) throw wrong(set.changes);
          if (column.only) throw wrong(`${column.label} cannot be changed by an import`);
          if (column.kind === 'parts' && !empty(now)) throw wrong(`${column.label} is already filled in. Change it in the ERP`);
          doc.set(column.path, next);
          values.set(column.path, next);
          changes.push({ label: column.label, from: String(now).slice(0, 200), to: String(then).slice(0, 200) });
        }
        if (!changes.length) { done.skipped += 1; return; }
      }
      if (set.noPasswords && given.some(({ column, i }) => values.has(column.path) && hidesPassword(cells[i]))) throw wrong('It has a password in it. Take it out of the file first');
      for (const p of set.unique || []) {
        const v = normal(at(doc, p));
        if (v && uniques[p].has(v) && uniques[p].get(v) !== String(doc._id)) throw wrong(`${columns.find((c) => c.path === p)?.label || p} "${at(doc, p)}" is already used`);
        if (v) uniques[p].set(v, String(doc._id));
      }

      const also = [];
      await set.check?.(doc, { req, isNew, before, outside, also, given: new Set(values.keys()) });
      await doc.validate();
      if (save) {
        for (const other of also) await other.constructor.insertMany([other]);
        try {
          if (isNew && set.insert) await set.model.insertMany([doc]);
          else await doc.save();
        } catch (err) {
          for (const other of also) await other.constructor.deleteOne({ _id: other._id });
          throw err;
        }
        saved.push({ doc, isNew, before });
      }
      done[isNew ? 'added' : 'changed'] += 1;
      if (!save && shown.length < SHOWN) shown.push({ row, name: label(), add: isNew, changes });
    } catch (err) {
      if (!isRowError(err)) throw err;
      done.problems.push({ row, name: label(), text: inColumns(textOf(err), columns) });
    }
  }
  for (const row of rows) await one(row);

  if (saved.length && set.after) {
    try { await set.after(saved, req); } catch (err) {
      console.error('After an import:', err);
      done.problems.push({ row: 0, name: '', text: 'The rows are saved, but the totals that follow from them were not worked out again' });
    }
  }
  return { ...done, rows: rows.length, ignored, ...(!save && { shown }) };
}

module.exports = { MOST_ROWS, importTable };
