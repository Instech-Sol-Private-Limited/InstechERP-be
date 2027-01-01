// Nothing in the ERP is ever really deleted. Load this file before any model: from then on every model reads, deletes and
// writes through it, however the code asks for it (find, save, deleteMany, populate, aggregate and so on).
//
// - Every record has isDeleted. Deleting sets it to true, with who and when, and no query finds the record any more.
//   A filter that names isDeleted itself is left alone, and rawOf() gives the plain collection.
// - Every record that is added, changed or deleted is written in the activity log.
// - A name or number that has to be unique can be used again after its record was deleted: `deletedKey` is part of every
//   unique index, is empty on all records in use, and is different on every deleted one.
const mongoose = require('mongoose');
const { context } = require('../logs/context');
const { noteChanges } = require('./activity');

const LOGS = ['ActivityLog', 'SystemLog'];
const inUse = { isDeleted: { $ne: true } };
const live = (filter) => (filter && 'isDeleted' in filter ? filter : { ...filter, ...inUse });
const added = (doc) => ({ ...doc, isDeleted: false });
const onUpsert = (update, options) => (options?.upsert && !Array.isArray(update) ? { ...update, $setOnInsert: { ...update.$setOnInsert, isDeleted: false } } : update);
// `deletion` is the same on everything that one call deleted.
const deleting = (deletion) => [{ $set: { isDeleted: true, deletedAt: new Date(), deletedBy: context().user?._id || null, deletedKey: '$_id', deletion } }];

const rawOf = (name) => mongoose.connection.db.collection(mongoose.model(name).collection.collectionName);

function guard(model) {
  const name = model.modelName;
  const collection = model.collection;
  const raw = Object.fromEntries(['find', 'findOne', 'countDocuments', 'distinct', 'aggregate', 'insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'bulkWrite', 'createIndex', 'dropIndex', 'indexes'].map((m) => [m, collection[m].bind(collection)]));
  const list = async (filter, options) => (await raw.find(filter, options)).toArray();
  const byIds = (ids, session) => (ids.length ? list({ _id: { $in: ids } }, { session }) : []);
  const note = (action, pairs) => noteChanges(model, action, pairs);

  // ── Reading ───────────────────────────────────────────────────────────────
  collection.find = (filter, options) => raw.find(live(filter), options);
  collection.findOne = (filter, options) => raw.findOne(live(filter), options);
  collection.countDocuments = (filter, options) => raw.countDocuments(live(filter), options);
  collection.estimatedDocumentCount = (options) => raw.countDocuments(inUse, options);
  collection.distinct = (field, filter, options) => raw.distinct(field, live(filter), options);
  collection.aggregate = (pipeline = [], options) => {
    if (pipeline.some((stage) => ['$lookup', '$graphLookup', '$unionWith', '$geoNear', '$search'].some((k) => k in stage))) throw new Error('This would read records that are deleted. Use populate, or a second query.');
    return raw.aggregate([{ $match: inUse }, ...pipeline], options);
  };

  // ── Adding ────────────────────────────────────────────────────────────────
  collection.insertOne = async (doc, options) => {
    const result = await raw.insertOne(added(doc), options);
    await note('created', [[null, { ...doc, _id: result.insertedId }]]);
    return result;
  };
  collection.insertMany = async (docs, options) => {
    const write = docs.map(added);
    try {
      const result = await raw.insertMany(write, options);
      await note('created', write.map((doc) => [null, doc]));
      return result;
    } catch (err) {
      // Without `ordered` the others were saved, even when some were refused.
      if (write.some((d) => d._id)) await note('created', (await byIds(write.map((d) => d._id).filter(Boolean)).catch(() => [])).map((doc) => [null, doc]));
      throw err;
    }
  };

  // ── Changing ──────────────────────────────────────────────────────────────
  const changing = (method, { one = false, prepare = onUpsert } = {}) => async (filter, update, options = {}) => {
    const chosen = live(filter);
    const { session, sort } = options;
    const before = noteChanges.follows(model) ? await list(chosen, { session, ...(one && { limit: 1, ...(sort && { sort }) }) }) : null;
    const result = await raw[method](chosen, prepare(update, options), options);
    if (!before) return result;
    const old = new Map(before.map((doc) => [String(doc._id), doc]));
    // An update that added the record: updateOne gives its id, findOneAndUpdate does not always.
    const after = old.size ? await byIds(before.map((d) => d._id), session) : result?.upsertedId ? await byIds([result.upsertedId], session) : options.upsert && !('upsertedId' in (result || {})) ? await list(chosen, { session, limit: 1 }) : [];
    await note(old.size ? 'changed' : 'created', after.map((doc) => [old.get(String(doc._id)) || null, doc]));
    return result;
  };
  collection.updateOne = changing('updateOne', { one: true });
  collection.updateMany = changing('updateMany');
  collection.findOneAndUpdate = changing('findOneAndUpdate', { one: true });
  collection.replaceOne = changing('replaceOne', { one: true, prepare: added });
  collection.findOneAndReplace = changing('findOneAndReplace', { one: true, prepare: added });

  // ── Deleting ──────────────────────────────────────────────────────────────
  const noteDeleted = async (deletion, session) => note('deleted', (await list({ deletion }, { session })).map((doc) => [doc, null]));
  const softly = (method) => async (filter, { session } = {}) => {
    const deletion = new mongoose.Types.ObjectId();
    const { modifiedCount } = await raw[method](live(filter), deleting(deletion), { session });
    if (modifiedCount) await noteDeleted(deletion, session);
    return { acknowledged: true, deletedCount: modifiedCount };
  };
  collection.deleteOne = softly('updateOne');
  collection.deleteMany = softly('updateMany');
  collection.findOneAndDelete = async (filter, options = {}) => {
    const deletion = new mongoose.Types.ObjectId();
    const result = await raw.findOneAndUpdate(live(filter), deleting(deletion), { ...options, upsert: false, returnDocument: 'before' });
    await noteDeleted(deletion, options.session);
    return result;
  };

  // ── Several at once ───────────────────────────────────────────────────────
  collection.bulkWrite = async (ops, options = {}) => {
    const deletion = new mongoose.Types.ObjectId();
    const filters = [];
    const write = ops.map((op) => {
      const [[kind, what]] = Object.entries(op);
      if (kind === 'insertOne') return { insertOne: { document: added(what.document) } };
      const filter = live(what.filter);
      if (kind === 'deleteOne' || kind === 'deleteMany') return { [kind === 'deleteOne' ? 'updateOne' : 'updateMany']: { filter, update: deleting(deletion) } };
      filters.push(filter);
      if (kind === 'replaceOne') return { replaceOne: { ...what, filter, replacement: added(what.replacement) } };
      return { [kind]: { ...what, filter, update: onUpsert(what.update, what) } };
    });
    const { session } = options;
    const before = filters.length && noteChanges.follows(model) ? await list({ $or: filters }, { session }) : [];
    const result = await raw.bulkWrite(write, options);
    if (ops.some((op) => op.deleteOne || op.deleteMany)) await noteDeleted(deletion, session);
    if (noteChanges.follows(model)) {
      const old = new Map(before.map((doc) => [String(doc._id), doc]));
      await note('changed', (await byIds(before.map((d) => d._id), session)).filter((d) => !d.isDeleted).map((doc) => [old.get(String(doc._id)), doc]));
      await note('created', (await byIds([...Object.values(result.insertedIds || {}), ...Object.values(result.upsertedIds || {})], session)).map((doc) => [null, doc]));
    }
    return result;
  };

  // ── Unique names and numbers ──────────────────────────────────────────────
  collection.createIndex = async (keys, { name, ...options } = {}) => {
    if (!options.unique) return raw.createIndex(keys, { ...options, ...(name && { name }) });
    const made = await raw.createIndex({ ...keys, deletedKey: 1 }, options);
    // The index from before this file, which would still count the deleted records.
    const old = (await raw.indexes()).find((index) => index.unique && JSON.stringify(index.key) === JSON.stringify(keys));
    if (old) await raw.dropIndex(old.name);
    return made;
  };

  if (LOGS.includes(name)) {
    const refuse = async () => { throw new Error('The logs can only be added to.'); };
    for (const method of ['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany', 'bulkWrite']) collection[method] = refuse;
  }
}

const compile = mongoose.model.bind(mongoose);
if (mongoose.modelNames().length) throw new Error('Load utils/records before the models, or deleting would really delete.');
mongoose.model = (name, schema, ...rest) => {
  const model = compile(name, schema, ...rest);
  if (schema) guard(model);
  return model;
};

// Records from before this file get the column, and the unique indexes are ready before anybody can add a record.
async function prepare() {
  const models = mongoose.modelNames().map((name) => mongoose.model(name));
  for (const model of models) {
    await rawOf(model.modelName).updateMany({ isDeleted: { $exists: false } }, { $set: { isDeleted: false } });
    await model.init().catch((err) => console.error(`Indexes of ${model.modelName}:`, err));
  }
}

module.exports = { prepare, rawOf };
