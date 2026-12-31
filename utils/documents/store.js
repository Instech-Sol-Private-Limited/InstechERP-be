// Uploaded files and earlier versions, kept in a folder on the server and not in the database, which is small and would
// stop taking anything once it is full. The folder is outside the code, so an update never touches it. It needs a backup.
const { randomUUID } = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const zlib = require('zlib');
const { fail } = require('../hr/access');

const zip = promisify(zlib.gzip);
const unzip = promisify(zlib.gunzip);
const folder = () => process.env.FILES_DIR || path.join(os.homedir(), '.instech-erp', 'files');
const KEY = /^\d{4}-\d{2}\/[0-9a-f-]{36}$/;
const place = (key) => {
  if (!KEY.test(String(key))) throw fail(404, 'This file is not there any more.');
  return path.join(folder(), key);
};

async function put(data) {
  const key = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}`;
  const file = place(key);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, data, { mode: 0o600, flag: 'wx' });
  } catch (err) {
    console.error('Documents, saving a file:', err.message);
    await fs.rm(file, { force: true }).catch(() => {});
    throw fail(507, err.code === 'ENOSPC' ? 'The disk of the server is full, so nothing was saved.' : 'The server could not save this file. Please tell the Super Admin.');
  }
  return key;
}

async function get(key) {
  try {
    return await fs.readFile(place(key));
  } catch (err) {
    if (err.code === 'ENOENT') throw fail(404, 'This file is not on the server any more.');
    throw err;
  }
}

const remove = (...keys) => Promise.all(keys.flat().filter(Boolean).map((key) => fs.rm(place(key), { force: true }).catch((err) => console.error('Documents, removing a file:', err.message))));

const putJson = async (value) => put(await zip(JSON.stringify(value)));
const getJson = async (key) => JSON.parse(await unzip(await get(key)));

module.exports = { get, getJson, put, putJson, remove };
