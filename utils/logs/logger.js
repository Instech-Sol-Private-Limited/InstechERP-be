// The system log, in the way of Serilog: events with a level, a message template and its values, one JSON line each.
// Everything goes into a file for each day, in the compact format that Serilog tools such as Seq can open
// (@t time, @l level, @mt template, @x error). What matters also goes into the database, for Admin > Activity and logs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const mongoose = require('mongoose');
const { todayKey } = require('../calendar');
const { context } = require('./context');

const LEVELS = ['Information', 'Warning', 'Error', 'Fatal'];
const WAITING = 2000; // events kept while the database cannot be reached
const print = { error: console.error.bind(console), warn: console.warn.bind(console) };
const folder = () => process.env.LOG_DIR || path.join(os.homedir(), '.instech-erp', 'logs');

// Nothing that opens a door is ever written down.
const mask = (text) => String(text)
  .replace(/(mongodb(?:\+srv)?:\/\/)[^@\s]*@/gi, '$1***@')
  .replace(/\b(Bearer\s+)\S+/gi, '$1***')
  .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '***')
  .replace(/\b(sk-ant-)[\w-]+/g, '$1***')
  .replace(/((?:password|passcode|secret|api[_-]?key|token)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1***');
const clean = (value) => (typeof value === 'string' ? mask(value).slice(0, 2000) : value);

let complained = false;
const complain = (what, err) => {
  if (!complained) print.error(`System log, ${what}:`, err.message);
  complained = true;
};

function toFile(event) {
  try {
    const { at, level, template, message, error, values } = event;
    const line = JSON.stringify({ '@t': at.toISOString(), '@l': level, '@mt': template, '@m': message, ...(error && { '@x': error }), ...values });
    fs.mkdirSync(folder(), { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(folder(), `erp-${todayKey(at)}.log`), `${line}\n`, { mode: 0o600 });
  } catch (err) { complain('file', err); }
}

let waiting = [];
let timer = null;
async function toDatabase() {
  timer = null;
  const events = waiting;
  waiting = [];
  try {
    if (events.length && mongoose.connection.readyState === 1) await mongoose.connection.db.collection('systemlogs').insertMany(events);
    else waiting = events;
  } catch (err) {
    complain('database', err);
    waiting = [...events, ...waiting];
  }
  waiting = waiting.slice(-WAITING);
}
function later() {
  if (timer) return;
  timer = setTimeout(toDatabase, 1000);
  timer.unref();
}

// write('Warning', '{Method} {Path} answered {Status}', { Method: 'GET', Path: '/api/x', Status: 404 })
// `quiet` events are only in the file.
function write(level, template, given = {}, { error = '', quiet = false } = {}) {
  const { id, user, ip } = context();
  const values = Object.fromEntries(Object.entries({ ...given, RequestId: id, User: user?.name, Ip: ip }).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, clean(v)]));
  const message = template.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? '');
  const event = { at: new Date(), level, template, message, error: mask(error).slice(0, 8000), values, request: id || null, by: user?._id || null, isDeleted: false };
  toFile(event);
  if (quiet) return;
  waiting.push(event);
  later();
}

// What the rest of the ERP prints with console.error and console.warn is an event too.
const textOf = (part) => (part instanceof Error ? part.message : typeof part === 'string' ? part : JSON.stringify(part));
function listenToConsole() {
  for (const [name, level] of [['error', 'Error'], ['warn', 'Warning']]) {
    console[name] = (...parts) => {
      print[name](...parts);
      const found = parts.find((p) => p instanceof Error);
      const text = parts.map(textOf).join(' ');
      // An error printed as its stack: the first line says what happened, the rest is where.
      write(level, '{Text}', { Text: text.split('\n')[0] }, { error: found?.stack || (text.includes('\n') ? text : '') });
    };
  }
  process.on('uncaughtExceptionMonitor', (err) => write('Fatal', 'The ERP stopped: {Text}', { Text: err?.message || String(err) }, { error: err?.stack || '' }));
}

module.exports = { LEVELS, listenToConsole, mask, toDatabase, write };
