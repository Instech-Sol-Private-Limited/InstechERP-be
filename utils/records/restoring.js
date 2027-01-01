// Brings a deleted record back, with everything that the same click deleted along with it: an employee with their
// attendance and login, a project with its tasks and payments. Links that were cut then are put back too.
const mongoose = require('mongoose');
const ActivityLog = require('../../models/ActivityLog');
const { fail } = require('../hr/access');
const { rawOf } = require('.');
const { clean, labelOf, noteChanges, same } = require('./activity');
const { kindName } = require('./names');

const MARKS = ['deletedAt', 'deletedBy', 'deletedKey', 'deletion'];
const isId = (v) => v?._bsontype === 'ObjectId';
const called = (model, doc) => [kindName(model), labelOf(doc) && `"${labelOf(doc)}"`].filter(Boolean).join(' ');

// Every id in a value, however deep.
function idsIn(value, found = new Set()) {
  if (isId(value)) found.add(String(value));
  else if (Array.isArray(value)) value.forEach((v) => idsIn(v, found));
  else if (value && typeof value === 'object' && !value._bsontype && !(value instanceof Date) && !Buffer.isBuffer(value)) Object.values(value).forEach((v) => idsIn(v, found));
  return found;
}

// ── What comes back ─────────────────────────────────────────────────────────
// Only records that belong together: ten tasks deleted with one click stay ten separate tasks.
async function familyOf(mayRead, model, _id) {
  const last = await ActivityLog.findOne({ ...mayRead, action: 'deleted', model, 'items.record': _id }).sort('-at -_id').lean();
  if (!last) return null;
  const entries = last.request ? await ActivityLog.find({ ...mayRead, action: 'deleted', request: last.request }).lean() : [last];
  const ids = entries.flatMap((e) => e.items.map((i) => i.record));
  // Restored since, and then deleted another time: that is another story.
  const later = last.request ? await ActivityLog.find({ action: 'deleted', request: { $ne: last.request }, at: { $gt: last.at }, 'items.record': { $in: ids } }).select('items.record').lean() : [];
  const moved = new Set(later.flatMap((e) => e.items.map((i) => String(i.record))));
  const byModel = new Map();
  for (const e of entries) if (mongoose.modelNames().includes(e.model)) byModel.set(e.model, [...(byModel.get(e.model) || []), ...e.items.map((i) => i.record).filter((id) => !moved.has(String(id)))]);
  const all = new Map();
  await Promise.all([...byModel].map(async ([name, list]) => {
    const docs = await rawOf(name).find({ _id: { $in: list }, isDeleted: true }, { projection: { file: 0, image: 0, content: 0 } }).toArray();
    for (const doc of docs) all.set(String(doc._id), { model: name, doc });
  }));
  const target = all.get(String(_id));
  if (!target) return null;

  for (const [id, one] of all) {
    const { deletedBy, deletedKey, deletion, ...rest } = one.doc;
    one.needs = [...idsIn(rest)].filter((other) => other !== id && all.has(other));
    one.near = new Set([...(one.near || []), ...one.needs]);
    for (const other of one.needs) { const o = all.get(other); o.near = (o.near || new Set()).add(id); }
  }
  const family = new Set([String(_id)]);
  for (const id of family) all.get(id).near.forEach((other) => family.add(other));

  // First what others need, and the chosen record as early as possible.
  const ordered = [];
  const seen = new Set();
  const take = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    all.get(id).needs.forEach(take);
    ordered.push(all.get(id));
  };
  take(String(_id));
  ordered.forEach((one) => { one.must = true; });
  family.forEach(take);
  return { target, records: ordered, request: last.request };
}

// ── What stands in the way ──────────────────────────────────────────────────
const PARENTS = ['employee', 'project', 'person', 'lead', 'mailbox', 'document', 'borrowed', 'leaveRequest'];
const MAY_MISS = { Project: ['lead'], Payroll: ['employee'] };

// What a record belongs to has to be there. Returns what is missing, in words.
async function missingFor({ model, doc }, coming) {
  for (const [key, type] of Object.entries(mongoose.model(model).schema.paths)) {
    const ref = type.options?.ref;
    const id = doc[key];
    if (!isId(id) || typeof ref !== 'string' || ref === 'User' || coming.has(String(id))) continue;
    if (!(type.isRequired || PARENTS.includes(key)) || MAY_MISS[model]?.includes(key)) continue;
    const parent = await rawOf(ref).findOne({ _id: id }, { projection: { file: 0, image: 0, content: 0 } }); // eslint-disable-line no-await-in-loop
    if (!parent) return `The ${kindName(ref).toLowerCase()} it belongs to is not in the ERP any more.`;
    if (parent.isDeleted) return `${called(ref, parent)}, which it belongs to, is deleted too. Restore that first.`;
    if (key === 'leaveRequest' && parent.status !== 'approved') return 'The leave it belongs to is not approved any more.';
  }
  return '';
}

const MONEY_DAYS = {
  Payment: ['date'], Expense: ['date', 'paidOn'], Payroll: ['month', 'paidDate'], PayrollRun: ['month'], MoneyTransfer: ['date'], MoneyAccount: ['openingDate'],
  CompanyLoan: ['startedOn'], Invoice: ['issueDate'], TaxDeposit: ['paidOn'], IncentivePayout: ['day'], CompanyAsset: ['boughtOn'],
};
async function checkMoney(owner, records) {
  // Loaded here, because these files load models of their own.
  await require('../accounts/periods').assertOpen(owner, ...records.flatMap(({ model, doc }) => (MONEY_DAYS[model] || []).map((key) => doc[key]))).catch((err) => { throw err.status ? fail(err.status, err.message.replace('Use a later date, or ask', 'Ask')) : err; });
  for (const { model, doc } of records) {
    if (model === 'Payroll' && doc.employee && (await mongoose.model('Payroll').exists({ owner, employee: doc.employee, month: doc.month }))) throw fail(409, `There is another salary of ${doc.employeeName || 'this employee'} for ${doc.month} now. Delete that one first.`); // eslint-disable-line no-await-in-loop
  }
}

// ── Links that were cut ─────────────────────────────────────────────────────
// Money that no longer fits what it belongs to would be counted twice, so there the whole thing has to be as it was left.
const STRICT = ['CompanyLoan', 'StaffLoan', 'PaymentStage', 'BdMoney', 'TaxDeposit'];
const whole = (value) => !JSON.stringify(value ?? null).match(/\(hidden\)|\(file\)|\(picture\)|…"/);

// The place of a change in a record. Records inside records are found by their ids.
function placeOf(doc, { path, ids = [] }) {
  const keys = path.split('.');
  const way = [...ids];
  let at = doc;
  for (const key of keys.slice(0, -1)) {
    at = at?.[key];
    if (Array.isArray(at)) { const id = String(way.shift()); at = at.find((v) => String(v?._id) === id); }
  }
  return at && typeof at === 'object' ? { at, key: keys[keys.length - 1] } : null;
}

// Puts one change back in `doc`. False when somebody has changed it since.
function putBack(doc, change) {
  const place = placeOf(doc, change);
  if (!place || !whole(change.before)) return false;
  const { at, key } = place;
  if (change.kind === 'removed') {
    const now = Array.isArray(at[key]) ? at[key] : [];
    const there = new Set(now.map((v) => String(v?._id || v)));
    at[key] = [...now, ...[change.before].flat().filter((v) => !there.has(String(v?._id || v)))];
    return true;
  }
  if (!same(clean(at[key], key), change.after)) return false;
  const empty = Array.isArray(at[key]) ? [] : typeof at[key] === 'string' ? '' : null;
  at[key] = change.before ?? empty;
  return true;
}

// [{ model, before, after }] for the records in use that lost their link to something in the family.
async function cutLinks(mayRead, request, records) {
  if (!request) return [];
  const coming = new Set(records.map(({ doc }) => String(doc._id)));
  const pointed = new Set(records.flatMap(({ doc }) => (doc.borrowed ? [String(doc.borrowed)] : [])));
  const about = (c) => [...idsIn(c.before)].some((id) => coming.has(id));
  const changed = new Map(); // one record can be changed more than once
  for (const entry of await ActivityLog.find({ ...mayRead, action: 'changed', request }).sort('at _id').lean()) {
    for (const item of entry.items) {
      const key = String(item.record);
      changed.set(key, { model: entry.model, id: item.record, changes: [...(changed.get(key)?.changes || []), ...item.changes.filter((c) => c.kind !== 'added')] });
    }
  }
  const links = [];
  for (const { model, id, changes } of changed.values()) {
    // The totals of a project are worked out again, and salary sheets read the salaries themselves.
    const wanted = model === 'Project' ? changes.filter(about) : changes;
    if (model === 'PayrollRun' || coming.has(String(id)) || !(wanted.some(about) || (model === 'CompanyLoan' && pointed.has(String(id))))) continue;
    const before = await rawOf(model).findOne({ _id: id, isDeleted: { $ne: true } }); // eslint-disable-line no-await-in-loop
    const strict = STRICT.includes(model);
    if (!before && strict) throw fail(409, `The ${kindName(model).toLowerCase()} this belonged to is deleted now. Restore that first.`);
    if (!before) continue;
    const after = structured(before);
    const done = [...wanted].reverse().map((c) => putBack(after, c));
    if (strict && done.includes(false)) throw fail(409, `${called(model, before)} has changed since, so this can no longer be put back. Add it again instead.`);
    if (done.includes(true)) links.push({ model, before, after, keys: [...new Set(wanted.map((c) => c.path.split('.')[0]))] });
  }
  return links;
}
// A copy that keeps ids and dates as they are.
function structured(value) {
  if (Array.isArray(value)) return value.map(structured);
  if (value && typeof value === 'object' && !value._bsontype && !(value instanceof Date) && !Buffer.isBuffer(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, structured(v)]));
  return value;
}

// ── Bringing back ───────────────────────────────────────────────────────────
async function bringBack(owner, { model, doc }) {
  const set = { isDeleted: false };
  // Projects and payments are looked up through their creator.
  if (['Project', 'Payment'].includes(model) && !(await rawOf('User').findOne({ _id: doc.user, isDeleted: { $ne: true } }, { projection: { _id: 1 } }))) set.user = owner;
  const { matchedCount } = await rawOf(model).updateOne({ _id: doc._id, isDeleted: true }, {
    $set: set,
    $unset: Object.fromEntries(MARKS.map((k) => [k, ''])),
    ...(model === 'User' && { $inc: { session: 1 } }), // whoever was signed in then has to sign in again
  });
  return matchedCount > 0;
}
const takeAway = ({ model, doc }) => rawOf(model).updateOne({ _id: doc._id }, { $set: { isDeleted: true, ...Object.fromEntries(MARKS.map((k) => [k, doc[k] ?? null])), ...(['Project', 'Payment'].includes(model) && { user: doc.user }) } });

const gone = () => fail(404, 'This record is not among the deleted ones.');

async function restore({ owner, user, mayRead, model, _id }) {
  const family = await familyOf(mayRead, model, _id);
  if (!family) throw gone();
  if (user.role !== 'superadmin' && family.records.some((r) => r.model === 'User' && r.doc.role === 'superadmin')) throw fail(403, 'Only the Super Admin can restore this login.');
  const coming = new Set(family.records.map(({ doc }) => String(doc._id)));
  const left = []; // what could not come along, and why
  const out = new Set();
  const records = [];
  for (const one of family.records) {
    const why = one.needs.some((id) => out.has(id)) ? 'Something it belongs to could not be restored.' : await missingFor(one, coming); // eslint-disable-line no-await-in-loop
    if (why && one.must) throw fail(409, why);
    if (why) { out.add(String(one.doc._id)); left.push({ name: called(one.model, one.doc), why }); } else records.push(one);
  }
  await checkMoney(owner, records);
  const links = await cutLinks(mayRead, family.request, records);

  const back = [];
  const undo = async () => { for (const one of back.reverse()) await takeAway(one); }; // eslint-disable-line no-await-in-loop
  for (const one of records) {
    if (one.needs.some((id) => out.has(id))) { out.add(String(one.doc._id)); left.push({ name: called(one.model, one.doc), why: 'Something it belongs to could not be restored.' }); continue; }
    try {
      if (await bringBack(owner, one)) back.push(one); // eslint-disable-line no-await-in-loop
      else if (one === family.target) throw fail(409, 'Somebody has just restored this. Refresh and look again.');
    } catch (err) {
      const taken = err.code === 11000;
      if (one.must || !taken) {
        await undo(); // eslint-disable-line no-await-in-loop
        throw taken ? fail(409, `${called(one.model, one.doc)} cannot come back, because another record uses the same ${Object.keys(err.keyPattern || {}).includes('email') ? 'email' : 'name, number or day'} now. Change or delete that one first.`) : err;
      }
      out.add(String(one.doc._id));
      left.push({ name: called(one.model, one.doc), why: 'Another record has taken its place.' });
    }
  }

  const byModel = new Map();
  for (const one of back) byModel.set(one.model, [...(byModel.get(one.model) || []), one.doc]);
  for (const [name, docs] of byModel) await noteChanges(mongoose.model(name), 'restored', docs.map((doc) => [null, doc])); // eslint-disable-line no-await-in-loop

  // Through the model's own collection, so that the log has it.
  for (const { model: name, before, after, keys } of links) {
    const value = (doc) => Object.fromEntries(keys.map((k) => [k, doc[k] ?? null]));
    await mongoose.model(name).collection.updateOne({ _id: before._id, ...value(before) }, { $set: value(after) }); // eslint-disable-line no-await-in-loop
  }
  await workOut(owner, user, back);
  return { kind: kindName(model), label: labelOf(family.target.doc), count: back.length, left };
}

// Totals that were worked out without these records.
async function workOut(owner, user, back) {
  const { recalcProjectDelivery, recalcProjectFinancials } = require('../projectOps');
  const { updateProgress } = require('../projects/progress');
  const { syncOpenPayrollRuns } = require('../accounts/sheets');
  const of = (...models) => back.filter(({ model }) => models.includes(model)).map(({ doc }) => doc);
  const projects = (docs, key = 'project') => [...new Set(docs.map((doc) => doc[key]).filter(Boolean).map(String))];
  /* eslint-disable no-await-in-loop */
  for (const id of projects(of('Payment'))) await recalcProjectFinancials(id, owner);
  for (const id of projects(of('TimeLog', 'ProjectAssignment'))) await recalcProjectDelivery(id);
  for (const id of projects(of('ProjectTask'))) await updateProgress(id);
  for (const month of new Set(of('Payroll', 'PayrollRun').map((doc) => doc.month))) await syncOpenPayrollRuns(owner, month, user._id);
  /* eslint-enable no-await-in-loop */
}

// What would come along, counted by kind, to ask first.
async function companions(mayRead, model, _id) {
  const family = await familyOf(mayRead, model, _id);
  const counts = new Map();
  for (const one of family?.records || []) if (one !== family.target) counts.set(one.model, (counts.get(one.model) || 0) + 1);
  return [...counts].map(([name, count]) => ({ kind: kindName(name), count })).sort((a, b) => b.count - a.count);
}

module.exports = { companions, restore };
