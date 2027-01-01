// A copy of the whole database in a folder: one file for each collection, in the format of mongodump --gzip.
// Made here so that the server needs no MongoDB tools.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { pipeline } = require('stream/promises');
const zlib = require('zlib');
const { BSON } = require('mongoose').mongo;

const MANIFEST = 'backup.json';
const filesFolder = () => process.env.FILES_DIR || path.join(os.homedir(), '.instech-erp', 'files');
const backupsFolder = () => process.env.BACKUP_DIR || path.join(os.homedir(), '.instech-erp', 'backups');
const fileOf = (folder, name) => path.join(folder, `${encodeURIComponent(name)}.bson.gz`);

const collectionsOf = async (db) => (await db.listCollections().toArray()).filter((c) => (!c.type || c.type === 'collection') && !c.name.startsWith('system.')).map((c) => c.name).sort();

// Every record in a backup file, one at a time, as it was stored.
async function* records(file) {
  let rest = Buffer.alloc(0);
  const source = fs.createReadStream(file);
  const unzipped = source.pipe(zlib.createGunzip());
  source.on('error', (err) => unzipped.destroy(err));
  for await (const chunk of unzipped) {
    rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    while (rest.length >= 4 && rest.length >= rest.readInt32LE(0)) {
      const size = rest.readInt32LE(0);
      if (size < 5) throw new Error(`${path.basename(file)} is damaged`);
      yield rest.subarray(0, size);
      rest = rest.subarray(size);
    }
  }
  if (rest.length) throw new Error(`${path.basename(file)} is not complete`);
}

async function saveCollection(db, folder, name) {
  const hash = crypto.createHash('sha256');
  const zip = zlib.createGzip();
  const written = pipeline(zip, fs.createWriteStream(fileOf(folder, name), { mode: 0o600, flags: 'wx' }));
  written.catch(() => {}); // reported by the await below
  let count = 0;
  for await (const record of db.collection(name).find({}, { raw: true })) {
    hash.update(record);
    count += 1;
    if (!zip.write(record)) await Promise.race([once(zip, 'drain'), written]);
  }
  zip.end();
  await written;

  // Read it back from the disk: a backup that cannot be read is no backup.
  const check = crypto.createHash('sha256');
  let found = 0;
  for await (const record of records(fileOf(folder, name))) {
    BSON.deserialize(record);
    check.update(record);
    found += 1;
  }
  const sha256 = hash.digest('hex');
  if (found !== count || check.digest('hex') !== sha256) throw new Error(`the copy of ${name} is not the same as the original`);
  return { name, count, sha256 };
}

async function makeBackup(db) {
  const folder = path.join(backupsFolder(), `before-flush-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`);
  fs.mkdirSync(backupsFolder(), { recursive: true, mode: 0o700 });
  fs.mkdirSync(folder, { mode: 0o700 });
  const collections = [];
  for (const name of await collectionsOf(db)) collections.push(await saveCollection(db, folder, name));
  // Written last, so a folder with this file is a complete backup.
  fs.writeFileSync(path.join(folder, MANIFEST), JSON.stringify({ database: db.databaseName, at: new Date(), collections }, null, 2), { mode: 0o600 });
  return { folder, collections };
}

// Reads the whole backup before anything is changed.
async function openBackup(folder) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(folder, MANIFEST), 'utf8'));
  } catch {
    throw new Error(`There is no complete backup in ${folder}`);
  }
  for (const { name, count, sha256 } of manifest.collections) {
    const hash = crypto.createHash('sha256');
    let found = 0;
    for await (const record of records(fileOf(folder, name))) { hash.update(record); found += 1; }
    if (found !== count || hash.digest('hex') !== sha256) throw new Error(`The backup of ${name} is damaged`);
  }
  return manifest;
}

// Makes the collections of the backup as they were. Collections made since are left alone.
async function putBack(db, folder, manifest) {
  // Logins first, and nobody is removed before the old ones are back, so there is always a Super Admin.
  const order = [...manifest.collections].sort((a, b) => (b.name === 'users') - (a.name === 'users'));
  for (const { name } of order) {
    const collection = db.collection(name);
    const ids = [];
    for await (const record of records(fileOf(folder, name))) ids.push(BSON.deserialize(record, { promoteValues: false })._id);
    const removeNewer = () => collection.deleteMany({ _id: { $nin: ids } });
    // A newer record can hold a name or number that an old one needs, so those go first, except for the logins.
    const current = name === 'users' && ids.length ? await collection.countDocuments({ _id: { $in: ids } }) : 1;
    if (!current) throw new Error('None of the logins in this backup is in the database now. Nothing was changed.');
    await removeNewer();
    let batch = [];
    let size = 0;
    const flush = async () => {
      if (batch.length) await collection.bulkWrite(batch, { ordered: false });
      batch = [];
      size = 0;
    };
    for await (const record of records(fileOf(folder, name))) {
      const doc = BSON.deserialize(record, { promoteValues: false });
      batch.push({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } });
      size += record.length;
      if (batch.length >= 500 || size > 8e6) await flush();
    }
    await flush();
  }
}

// Uploaded files. They are moved and not deleted, so they take no extra space and can come back.
function moveFilesAway(folder) {
  const from = filesFolder();
  if (!fs.existsSync(from)) return { moved: false, reason: 'there are none' };
  try {
    fs.renameSync(from, path.join(folder, 'files'));
    return { moved: true };
  } catch (err) {
    return { moved: false, reason: `they could not be moved (${err.code}), so they are still in ${from}` };
  }
}

function moveFilesBack(folder) {
  const from = path.join(folder, 'files');
  if (!fs.existsSync(from)) return 0;
  let moved = 0;
  for (const month of fs.readdirSync(from)) {
    fs.mkdirSync(path.join(filesFolder(), month), { recursive: true, mode: 0o700 });
    for (const name of fs.readdirSync(path.join(from, month))) {
      fs.renameSync(path.join(from, month, name), path.join(filesFolder(), month, name));
      moved += 1;
    }
  }
  return moved;
}

module.exports = { collectionsOf, filesFolder, makeBackup, moveFilesAway, moveFilesBack, openBackup, putBack };
