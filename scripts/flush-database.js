/**
 * Empties the ERP so that it can start again: the records go, the settings and the Super Admin stay.
 *
 *   npm run flush -- --preview      only shows what would be deleted
 *   npm run flush                   shows it, makes a backup, asks, and then deletes
 *   npm run flush:undo -- <folder>  puts a backup back
 *
 * Options: --keep-login=name@company.com   another login that stays
 *          --keep=Policy,Vendor            models that stay this time
 *          --clear=Shift                   models that go this time
 * The lists are in utils/flush/lists.js.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { rawOf } = require('../utils/records'); // before the models
const mongoose = require('mongoose');
const { isPortalRole } = require('../utils/roles');
const { CLEAR, KEEP, LOGINS } = require('../utils/flush/lists');
const { collectionsOf, filesFolder, makeBackup, moveFilesAway, moveFilesBack, openBackup, putBack } = require('../utils/flush/backup');

const say = (text = '') => console.log(text);
const split = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);

function readOptions(args) {
  const options = { preview: false, undo: '', keep: [], clear: [], logins: [] };
  for (let i = 0; i < args.length; i += 1) {
    const [name, value = ''] = args[i].split(/=(.*)/s);
    if (name === '--preview' && !value) options.preview = true;
    else if (name === '--undo') options.undo = value || args[(i += 1)] || '?';
    else if (name === '--keep' && value) options.keep.push(...split(value));
    else if (name === '--clear' && value) options.clear.push(...split(value));
    else if (name === '--keep-login' && value) options.logins.push(...split(value.toLowerCase()));
    else throw new Error(`I do not know the option ${args[i]}. Nothing was changed.`);
  }
  return options;
}

function loadModels() {
  const folder = path.join(__dirname, '..', 'models');
  fs.readdirSync(folder).filter((f) => f.endsWith('.js')).forEach((f) => require(path.join(folder, f))); // eslint-disable-line
  return mongoose.modelNames();
}

// Which models stay and which go, after the options.
function plan({ keep, clear }) {
  const all = loadModels();
  const listed = [KEEP, CLEAR].flatMap((groups) => Object.values(groups).flat());
  const unknown = [...keep, ...clear].filter((name) => !listed.includes(name));
  if (unknown.length) throw new Error(`These names are not in utils/flush/lists.js: ${unknown.join(', ')}. For logins use --keep-login.`);
  const both = keep.filter((name) => clear.includes(name));
  if (both.length) throw new Error(`${both.join(', ')} cannot both stay and go.`);
  const missing = all.filter((name) => name !== LOGINS && !listed.includes(name));
  if (missing.length) throw new Error(`Add ${missing.join(', ')} to utils/flush/lists.js first, to say whether it stays or goes.`);
  const stays = (name) => keep.includes(name) || (Object.values(KEEP).flat().includes(name) && !clear.includes(name));
  const goes = listed.filter((name) => !stays(name));
  return { stays: listed.filter(stays), goes, groups: { ...KEEP, ...CLEAR } };
}

async function loginsToKeep(emails) {
  const User = mongoose.model(LOGINS);
  const users = await User.find({ $or: [{ role: 'superadmin' }, { email: { $in: emails } }] }).select('name email role status employee +password').lean();
  const lost = emails.filter((email) => !users.some((u) => u.email === email));
  if (lost.length) throw new Error(`There is no login with the address ${lost.join(', ')}.`);
  if (!users.some((u) => u.role === 'superadmin' && u.status === 'active' && u.password)) throw new Error('There is no active Super Admin in this database, so nobody could sign in afterwards.');
  return users;
}

// The records of a model that go. A few models hold settings or pictures of people, and those of the kept logins stay.
function filterFor(name, kept) {
  const ids = kept.map((u) => u._id);
  if (name === 'Picture') return { user: { $nin: ids } };
  if (name === 'Avatar') return { person: { $nin: ids } };
  return {};
}

// Personal settings of people who go, inside models that stay.
const personal = {
  Mailbox: (ids) => ({ shared: { $ne: true }, people: { $nin: ids } }),
  MailTemplate: (ids) => ({ audience: 'me', createdBy: { $nin: ids } }),
};

// Lists of people inside models that stay. Whoever goes is taken out of them.
const peopleIn = {
  Mailbox: ['people', (id) => id],
  AiSetting: ['blocked', (id) => id],
  AvatarSetting: ['people', (id) => id],
  BdSetting: ['rates', (rate) => rate.user],
};

async function preview(chosen, kept) {
  const ids = kept.map((u) => u._id);
  const count = (name, filter = {}) => rawOf(name).countDocuments(filter);
  const show = async (names, filter) => {
    let total = 0;
    for (const [group, models] of Object.entries(chosen.groups)) {
      const rows = [];
      for (const name of models.filter((m) => names.includes(m))) {
        const n = await count(name, filter(name));
        if (n) rows.push(`${name} ${n}`);
        total += n;
      }
      if (rows.length) say(`  ${group}: ${rows.join(', ')}`);
    }
    return total;
  };
  say('WILL BE DELETED');
  let total = await show(chosen.goes, (name) => filterFor(name, kept));
  for (const [name, filter] of Object.entries(personal)) {
    const n = chosen.stays.includes(name) ? await count(name, filter(ids)) : 0;
    if (n) say(`  ${name === 'Mailbox' ? 'Mailboxes of people who go (only the connection in the ERP, the mailbox itself stays at the provider)' : 'Private email templates of people who go'}: ${n}`);
    total += n;
  }
  const logins = await count(LOGINS, { _id: { $nin: ids } });
  say(`  Logins: ${logins}`);
  say(`  Total: ${total + logins} records`);
  if (chosen.goes.includes('OfficeDocument')) say(`  The uploaded files in ${filesFolder()} are moved into the backup, not deleted.`);
  say('\nSTAYS');
  await show(chosen.stays, (name) => (personal[name] ? { $nor: [personal[name](ids)] } : {}));
  const known = new Set(mongoose.modelNames().map((name) => mongoose.model(name).collection.collectionName));
  const others = (await collectionsOf(mongoose.connection.db)).filter((name) => !known.has(name));
  if (others.length) say(`  Not part of this ERP, left alone: ${others.join(', ')}`);
  say('\nLOGINS THAT STAY');
  kept.forEach((u) => say(`  ${u.name} <${u.email}>, ${u.role}${u.status === 'active' ? '' : `, ${u.status}`}`));
}

async function deleteRecords(chosen, kept) {
  const ids = kept.map((u) => u._id);
  const model = rawOf; // the plain collection: this is the one place where records really go, also those deleted in the ERP
  const now = new Date();
  for (const name of chosen.goes) await model(name).deleteMany(filterFor(name, kept));

  for (const [name, filter] of Object.entries(personal)) if (chosen.stays.includes(name)) await model(name).deleteMany(filter(ids));
  const notKept = { $nin: ids };
  const staying = new Set(ids.map(String));
  for (const [name, [field, person]] of Object.entries(peopleIn)) {
    for (const row of chosen.stays.includes(name) ? await model(name).find({}).toArray() : []) {
      const list = (row[field] || []).filter((item) => staying.has(String(person(item))));
      if (list.length !== (row[field] || []).length) await model(name).updateOne({ _id: row._id }, { $set: { [field]: list } });
    }
  }
  if (chosen.stays.includes('TaxDate')) await model('TaxDate').updateMany({}, { $set: { done: [] } });
  if (chosen.stays.includes('Automation')) await model('Automation').updateMany({}, { $set: { runCount: 0, lastRunAt: null } });

  // The logins go last and by exception: the collection is never empty, not even for a moment.
  const User = model(LOGINS);
  await User.updateMany({ _id: { $in: ids } }, { $set: { accessRequest: null, updatedAt: now, ...(chosen.goes.includes('Employee') && { employee: null }) } });
  await User.deleteMany({ _id: notKept });
  const left = await User.countDocuments({});
  await model('ActivityLog').insertOne({ at: now, owner: kept.find((u) => u.role === 'superadmin')._id, by: null, byName: 'npm run flush', action: 'flushed', model: '', count: 1, items: [], privateTo: null, request: null, ip: '', isDeleted: false });
  if (left !== ids.length) throw new Error(`${left} logins are left and ${ids.length} were expected`);
}

async function automationsNaming(kept) {
  const ids = new Set(kept.map((u) => String(u._id)));
  const rows = await mongoose.model('Automation').find().select('name steps conditions').lean();
  return rows.filter((a) => [...JSON.stringify([a.steps, a.conditions]).matchAll(/user:([0-9a-f]{24})/g)].some(([, id]) => !ids.has(id))).map((a) => a.name);
}

async function erpIsRunning() {
  try {
    const answer = await fetch(`http://127.0.0.1:${process.env.PORT || 5010}/api/health`, { signal: AbortSignal.timeout(5000) });
    return answer.ok;
  } catch (err) {
    return err.name === 'TimeoutError';
  }
}
const STOP_FIRST = 'The ERP is still running and would keep writing. Stop it first: pm2 stop InstechERP-be';

const needKeyboard = () => { if (!process.stdin.isTTY) throw new Error('This has to be confirmed by somebody at the keyboard. Nothing was changed.'); };

async function ask(question, answer) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C or Ctrl+D is a no.
  const typed = await new Promise((resolve) => { rl.once('close', () => resolve('')); rl.question(question).then(resolve, () => resolve('')); });
  rl.close();
  return typed.trim() === answer;
}

async function undo(folder) {
  if (folder === '?') throw new Error('Name the backup folder: npm run flush:undo -- <folder>');
  const backup = path.resolve(folder);
  const manifest = await openBackup(backup);
  const { db } = mongoose.connection;
  say(`Backup of ${manifest.database}, made ${manifest.at}, ${manifest.collections.reduce((n, c) => n + c.count, 0)} records.`);
  if (manifest.database !== db.databaseName) throw new Error(`This backup is of ${manifest.database}, but the ERP uses ${db.databaseName}.`);
  needKeyboard();
  if (await erpIsRunning()) throw new Error(STOP_FIRST);
  say('Everything goes back to how it was then. Whatever was added to the ERP since is lost.');
  if (!(await ask('Type UNDO to go on: ', 'UNDO'))) return say('Nothing was changed.');
  await putBack(db, backup, manifest);
  const files = moveFilesBack(backup);
  return say(`Done. The records are back${files ? `, and so are ${files} uploaded files` : ''}. Start the ERP again: pm2 start InstechERP-be`);
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const chosen = plan(options);
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set in the .env file.');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const { db, host } = mongoose.connection;
  say(`Database ${db.databaseName} on ${host}\n`);
  if (options.undo) return undo(options.undo);

  const kept = await loginsToKeep(options.logins);
  const portal = kept.filter((u) => isPortalRole(u.role));
  if (portal.length && chosen.goes.includes('Employee')) throw new Error(`${portal.map((u) => u.email).join(', ')} cannot sign in without an employee record, and those are cleared. Add the person again in HR afterwards.`);
  await preview(chosen, kept);
  if (options.preview) return say('\nThis was only a preview. Nothing was changed.');

  needKeyboard();
  if (await erpIsRunning()) throw new Error(STOP_FIRST);
  say('\nMaking a backup...');
  const { folder, collections } = await makeBackup(db);
  say(`The backup is complete and was read back: ${collections.reduce((n, c) => n + c.count, 0)} records in ${folder}`);
  say('It holds salaries and client details, so keep it private.\n');
  const word = `DELETE ${db.databaseName}`;
  if (!(await ask(`Type ${word} to delete the records above, or press Enter to stop: `, word))) return say('Nothing was deleted. The backup stays.');

  const again = `npm run flush:undo -- ${folder}`;
  try {
    await deleteRecords(chosen, kept);
  } catch (err) {
    throw new Error(`It stopped halfway: ${err.message}\nRun it again to finish, or put everything back with: ${again}`);
  }
  say('\nDone. The records are deleted.');
  if (chosen.goes.includes('OfficeDocument')) {
    const files = moveFilesAway(folder);
    say(files.moved ? 'The uploaded files are in the backup too.' : `Uploaded files: ${files.reason}.`);
  }
  if (chosen.stays.includes('Automation')) {
    const names = await automationsNaming(kept);
    if (names.length) say(`These automations name people who are gone, so choose somebody else in them: ${names.join(', ')}`);
  }
  say('Start the ERP again:   pm2 start InstechERP-be');
  return say(`To put everything back: ${again}`);
}

main()
  .catch((err) => { console.error(`\nStopped: ${err.message}`); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
