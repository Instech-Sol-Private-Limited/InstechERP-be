// Turns the fields of a record into the cells of a sheet, and back. Everything here works with plain text and numbers,
// so a file can be opened, changed and brought back.
const { companyTimeToDate, isDateKey, localClock } = require('../calendar');

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const wrong = (message) => Object.assign(new Error(message), { status: 400, cell: true });
const empty = (value) => value === null || value === undefined || value === '';

const plain = (text) => String(text).trim().toLowerCase().replace(/[\s_\-/]+/g, ' ');
const words = (value) => { const text = String(value).replaceAll('_', ' '); return text[0].toUpperCase() + text.slice(1); };

// Days are written 2026-12-31. What people type is understood too, with the day first: 31/12/2026 or 31 Dec 2026.
function readDay(value) {
  const text = String(value).trim();
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  const typed = text.match(/^(\d{1,2})[/.\- ]([a-z]{3,9}|\d{1,2})[/.\-, ]+(\d{4})$/i);
  const parts = iso ? [iso[1], iso[2], iso[3]] : typed && [typed[3], /\d/.test(typed[2]) ? typed[2] : MONTHS.indexOf(typed[2].slice(0, 3).toLowerCase()) + 1, typed[1]];
  const key = parts && [parts[0], String(parts[1]).padStart(2, '0'), String(parts[2]).padStart(2, '0')].join('-');
  if (!key || !isDateKey(key)) throw wrong(`"${text.slice(0, 40)}" is not a date. Write it as 2026-12-31`);
  return key;
}
function readNumber(value) {
  if (typeof value === 'number') return value;
  const text = String(value).replace(/^(rs\.?|pkr|usd|\$)\s*/i, '').replace(/[,\s]/g, '').replace(/%$/, '');
  if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) throw wrong(`"${String(value).slice(0, 40)}" is not a number`);
  return Number(text);
}
function readYes(value) {
  const text = plain(value);
  if (['yes', 'y', 'true', '1'].includes(text)) return true;
  if (['no', 'n', 'false', '0'].includes(text)) return false;
  throw wrong(`Write Yes or No instead of "${String(value).slice(0, 40)}"`);
}
function readChoice(value, choices) {
  const found = choices.find((c) => !empty(c) && plain(c) === plain(value));
  if (found === undefined) throw wrong(`"${String(value).slice(0, 40)}" is not one of: ${choices.filter((c) => !empty(c)).map(words).join(', ')}`);
  return found;
}
function readTime(value) {
  const text = String(value).trim();
  const found = text.match(/^(.*?)[T ]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/);
  if (!found || Number(found[2]) > 23 || Number(found[3]) > 59) throw wrong(`"${text.slice(0, 40)}" is not a time. Write it as 2026-12-31 09:30`);
  return companyTimeToDate(`${readDay(found[1])}T${found[2].padStart(2, '0')}:${found[3]}:00`);
}

const showDay = (date) => new Date(date).toISOString().slice(0, 10);
const showTime = (date) => localClock(new Date(date)).toISOString().slice(0, 16).replace('T', ' ');

// What a field holds, from its schema. `flag` decides where the schema cannot.
function kindOf(type, flag) {
  if (flag.json) return 'json';
  if (flag.time) return 'time';
  if (flag.weekdays) return 'weekdays';
  if (flag.parts) return 'parts';
  if (!type) return 'text';
  const caster = type.embeddedSchemaType || type.caster;
  if (type.instance === 'Array') return caster?.options?.ref || flag.ref ? 'refs' : caster?.instance === 'Number' ? 'numbers' : 'texts';
  if (flag.ref || type.options?.ref) return 'ref';
  if (type.instance === 'Number') return 'number';
  if (type.instance === 'Boolean') return 'yes';
  if (type.instance === 'Date') return 'date';
  if (type.options?.enum) return 'choice';
  if (String(type.options?.match?.[0] || type.options?.match || '').includes('\\d{4}-\\d{2}-\\d{2}') || flag.day) return 'day';
  return 'text';
}
const choicesOf = (type) => type?.enumValues || [];

// Several parts in one cell: one line for each, its fields between " | ".
const guard = (text) => String(text).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, '\\n').replace(/\r/g, '');
const split = (line) => {
  const fields = [''];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\' && i + 1 < line.length) { i += 1; fields[fields.length - 1] += line[i] === 'n' ? '\n' : line[i]; } else if (line[i] === '|') fields.push('');
    else fields[fields.length - 1] += line[i];
  }
  return fields.map((f) => f.trim());
};

function show(column, value, names) {
  if (empty(value)) return '';
  switch (column.kind) {
    case 'number': return Number(value);
    case 'yes': return value ? 'Yes' : 'No';
    case 'date': return showDay(value);
    case 'time': return showTime(value);
    case 'choice': return words(value);
    case 'weekdays': return value.map((d) => WEEKDAYS[d]).join(', ');
    case 'numbers': return value.join(', ');
    case 'texts': return value.map((v) => (column.choices.length ? words(v) : String(v))).join(column.lines ? '\n' : ', ');
    case 'ref': return names(column.ref, value);
    case 'refs': return value.map((v) => names(column.ref, v)).filter(Boolean).join('; ');
    case 'json': return JSON.stringify(value);
    case 'parts': return value.map((part) => column.fields.map((f) => guard(show(f, f.path.split('.').reduce((at, k) => at?.[k], part), names))).join(' | ')).join('\n');
    default: return String(value);
  }
}

// `find(model, text)` gives the id behind a name.
function read(column, value, find) {
  switch (column.kind) {
    case 'number': return readNumber(value);
    case 'yes': return readYes(value);
    case 'date': return new Date(`${readDay(value)}T00:00:00.000Z`);
    case 'day': return readDay(value);
    case 'time': return readTime(value);
    case 'choice': return readChoice(value, column.choices);
    case 'weekdays': return String(value).split(/[,;\s]+/).filter(Boolean).map((d) => { const at = WEEKDAYS.findIndex((w) => w.toLowerCase() === d.slice(0, 3).toLowerCase()); if (at < 0) throw wrong(`"${d}" is not a day of the week. Write Mon, Tue and so on`); return at; });
    case 'numbers': return String(value).split(/[,;]/).map((v) => v.trim()).filter(Boolean).map(readNumber);
    case 'texts': return String(value).split(column.lines ? /\r?\n/ : /[,\n]/).map((v) => v.trim()).filter(Boolean).map((v) => (column.choices.length ? readChoice(v, column.choices) : v));
    case 'ref': return find(column.ref, value);
    case 'refs': return String(value).split(';').map((v) => v.trim()).filter(Boolean).map((v) => find(column.ref, v));
    case 'parts': return String(value).split(/\r?\n/).filter((l) => l.trim()).map((line) => {
      const fields = split(line);
      const part = {};
      column.fields.forEach((f, i) => { if (!empty(fields[i])) part[f.path] = read(f, fields[i], find); });
      return part;
    });
    default: return String(value).trim();
  }
}

module.exports = { choicesOf, empty, kindOf, plain, read, readDay, show, wrong };
