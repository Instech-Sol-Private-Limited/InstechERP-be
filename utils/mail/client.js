// Talks to the mail server: IMAP for reading, SMTP for sending.
const Mailbox = require('../../models/Mailbox');
const { fail } = require('../hr/access');
const providers = require('./providers');
const { decrypt } = require('./secrets');

const IDLE_MS = 3 * 60 * 1000; // a connection nobody uses is closed
const LOGIN_FAILED = 'The mail server did not accept this address and password.';
const UNREACHABLE = 'The mail server cannot be reached right now. Please try again in a moment.';

// Loaded when needed, so that a server without these packages still runs the rest of the ERP.
function load(name) {
  try {
    return require(name);
  } catch (err) {
    console.error('Email:', err.message);
    throw fail(503, 'Email is not installed on the server yet. Run "npm install" in the backend folder with Node 20 or newer, and restart it.');
  }
}

async function openImap({ address, provider }, password) {
  const { ImapFlow } = load('imapflow');
  const { host, port, ...extra } = providers[provider].imap;
  const client = new ImapFlow({ host, port, secure: true, auth: { user: address, pass: password }, logger: false, disableAutoIdle: true, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 60000, ...extra });
  client.on('error', () => {}); // a dropped connection is noticed by whoever uses it next
  try {
    await client.connect();
  } catch (err) {
    client.close();
    if (err.authenticationFailed) throw Object.assign(fail(400, LOGIN_FAILED), { loginFailed: true });
    console.error(`Email, ${host}:`, err.message);
    throw fail(502, UNREACHABLE);
  }
  return client;
}

function transportFor({ address, provider }, password) {
  const { host, port, ...extra } = providers[provider].smtp;
  return load('nodemailer').createTransport({ host, port, secure: true, auth: { user: address, pass: password }, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 60000, ...extra });
}

// Signs in for reading and for sending before anything is saved.
async function checkLogin(mailbox, password) {
  const client = await openImap(mailbox, password);
  await client.logout().catch(() => {});
  const transport = transportFor(mailbox, password);
  try {
    await transport.verify();
  } catch (err) {
    if (err.code === 'EAUTH') throw Object.assign(fail(400, LOGIN_FAILED), { loginFailed: true });
    console.error('Email, sending:', err.message);
    throw fail(502, 'Reading works, but the server for sending cannot be reached. If this happens again, ask your hosting company whether outgoing port 465 is open.');
  } finally {
    transport.close();
  }
}

// Hostinger can need some minutes before a password that the ERP just set works everywhere.
const SETTLING_MS = 30 * 60 * 1000;
async function passwordRefused(mailbox) {
  if (mailbox.passwordSetAt && Date.now() - new Date(mailbox.passwordSetAt) < SETTLING_MS) return fail(503, `${mailbox.address} is still being set up at Hostinger. Please try again in a few minutes.`);
  await Mailbox.updateOne({ _id: mailbox._id, secret: mailbox.secret }, { needsPassword: true });
  return Object.assign(fail(409, `${mailbox.address} needs its password again.`), { code: 'MAILBOX_PASSWORD' });
}

async function passwordOf(mailbox) {
  if (mailbox.needsPassword) throw Object.assign(fail(409, `${mailbox.address} needs its password again.`), { code: 'MAILBOX_PASSWORD' });
  try {
    return decrypt(mailbox.secret, mailbox.address);
  } catch (err) {
    console.error('Email, saved password:', err.message);
    throw await passwordRefused(mailbox);
  }
}

// One connection per mailbox, shared by everyone who has it open.
const pool = new Map();
function drop(id) {
  const entry = pool.get(String(id));
  if (!entry) return;
  pool.delete(String(id));
  clearTimeout(entry.timer);
  entry.client.then((c) => c.logout().catch(() => c.close())).catch(() => {});
}

async function connection(mailbox) {
  const id = String(mailbox._id);
  let entry = pool.get(id);
  if (entry && (entry.secret !== mailbox.secret || (entry.ready && !entry.ready.usable))) {
    drop(id);
    entry = null;
  }
  if (!entry) {
    entry = { secret: mailbox.secret, users: 0 };
    entry.client = passwordOf(mailbox).then((password) => openImap(mailbox, password)).then((c) => (entry.ready = c));
    pool.set(id, entry);
    entry.client.catch(() => pool.get(id) === entry && pool.delete(id));
  }
  return entry;
}

async function use(mailbox, work, retried = false) {
  const entry = await connection(mailbox);
  let client;
  try {
    client = await entry.client;
  } catch (err) {
    throw err.loginFailed ? await passwordRefused(mailbox) : err;
  }
  entry.users += 1;
  clearTimeout(entry.timer);
  try {
    return await work(client);
  } catch (err) {
    if (err.status) throw err;
    if (!client.usable) {
      if (pool.get(String(mailbox._id)) === entry) drop(mailbox._id);
      if (!retried && !work.once) return await use(mailbox, work, true);
      throw fail(502, UNREACHABLE);
    }
    console.error('Email:', err.responseText || err.message);
    throw fail(502, 'The mail server could not do this. Please try again.');
  } finally {
    entry.users -= 1;
    if (!entry.users && pool.get(String(mailbox._id)) === entry) {
      entry.timer = setTimeout(() => drop(mailbox._id), IDLE_MS);
      entry.timer.unref();
    }
  }
}

// Runs `work(client)` with the folder open. `work.once` keeps it from being repeated after a lost connection.
// Only one folder is open at a time, so others wait their turn.
const inFolder = (mailbox, folder, work) => use(mailbox, Object.assign(async (client) => {
  let lock;
  try {
    lock = await client.getMailboxLock(folder);
  } catch (err) {
    if (client.usable) throw fail(404, 'This folder no longer exists.');
    throw err;
  }
  try {
    return await work(client);
  } finally {
    lock.release();
  }
}, { once: work.once }));

async function deliver(mailbox, envelope, raw) {
  const transport = transportFor(mailbox, await passwordOf(mailbox));
  try {
    return await transport.sendMail({ envelope, raw });
  } catch (err) {
    if (err.code === 'EAUTH') throw await passwordRefused(mailbox);
    console.error('Email, sending:', err.message);
    // What the mail server says is the useful part, such as a daily limit or an address that does not exist.
    if (err.responseCode) throw fail(502, `The mail server did not send it: ${String(err.response || '').replace(/\s+/g, ' ').slice(0, 200)}`);
    if (err.command === 'CONN') throw fail(502, UNREACHABLE);
    throw fail(502, 'It is not certain that this was sent, because the connection to the mail server broke. Look in Sent before you try again.');
  } finally {
    transport.close();
  }
}

module.exports = { checkLogin, deliver, drop, inFolder, load, use };
