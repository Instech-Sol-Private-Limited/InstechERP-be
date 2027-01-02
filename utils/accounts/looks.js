// Bills and expenses that are worth a second look: likely doubles, unusual amounts, wrong dates and missing receipts.
// It is worked out from the expenses each time. Only "This is right" is saved, on the expense.
const Expense = require('../../models/Expense');
const { addDays, todayKey } = require('../calendar');
const { getCurrencySetting, toPKR } = require('../currency');
const { emitEvent } = require('../events');

const DOUBLE_DAYS = 45;
const AGAIN_DAYS = 20; // the shortest time after which the same cost is simply next month's
const ENOUGH = 4; // earlier bills before "usual" means anything
const FAR_ABOVE = 2;
const LARGE = 50000; // PKR, from here a receipt is expected
const LOOK_BACK = 90;

const plain = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const keyOf = (date) => new Date(date).toISOString().slice(0, 10);
const apart = (a, b) => Math.abs(Date.parse(keyOf(a)) - Date.parse(keyOf(b))) / 86400000;
const showDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const money = (amount, currency) => `${currency === 'USD' ? '$' : 'Rs '}${Number(amount).toLocaleString('en-US', { maximumFractionDigits: currency === 'USD' ? 2 : 0 })}`;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\b/g;
const monthsIn = (title) => [...plain(title).matchAll(MONTH)].map((m) => MONTHS.indexOf(m[1]));
// The same letters in another order or with a typing mistake still count as the same title.
const pairsOf = (text) => { const t = plain(text).replace(/ /g, ''); return Array.from({ length: Math.max(t.length - 1, 0) }, (_, i) => t.slice(i, i + 2)); };
function similar(a, b) {
  if (plain(a) === plain(b)) return true;
  const [mine, other] = [pairsOf(a), pairsOf(b)];
  if (mine.length < 4 || other.length < 4) return false;
  const left = [...other];
  const shared = mine.filter((p) => { const at = left.indexOf(p); if (at >= 0) left.splice(at, 1); return at >= 0; }).length;
  return (2 * shared) / (mine.length + other.length) >= 0.8;
}
// "INV-0042", "inv 42" and "42" are often the same number, typed in differently.
const numberOf = (e) => plain(e.billNumber).replace(/ /g, '').replace(/^(invoice|inv|bill|no)+/, '').replace(/^0+/, '');
const supplierOf = (e) => plain(e.vendor);

// Why `e` looks like the earlier `old`, if it does.
function doubleOf(e, old) {
  const [mine, theirs] = [numberOf(e), numberOf(old)];
  const sameSupplier = !!supplierOf(e) && supplierOf(e) === supplierOf(old);
  const unknown = !supplierOf(e) || !supplierOf(old);
  if (mine.length >= 2 && mine === theirs && (sameSupplier || (unknown && similar(e.title, old.title)))) return 'number';
  if (e.amount !== old.amount || (e.currency || 'PKR') !== (old.currency || 'PKR') || apart(e.date, old.date) > DOUBLE_DAYS) return '';
  if (!sameSupplier && !similar(e.title, old.title)) return '';
  if (e.repeat && old.repeat && String(e.repeat) === String(old.repeat)) return '';
  if (mine && theirs) return ''; // two bills with different numbers
  const [now, before] = [monthsIn(e.title), monthsIn(old.title)];
  if (now.length && before.length && !now.some((m) => before.includes(m))) return ''; // rent for October and for November
  // Somebody has already said that this cost comes back.
  if (old.looked?.twice && apart(e.date, old.date) >= AGAIN_DAYS) return '';
  return 'amount';
}

const FIELDS = 'title vendor supplier billNumber amount currency date dueDate category status link note origin repeat looked createdBy createdAt paidOn approval taxWithheld';
const NORMAL = { origin: { $in: ['', null] }, category: { $ne: 'salary' } };
const older = (a, b) => a.createdAt - b.createdAt || String(a._id).localeCompare(String(b._id));
const short = ({ _id, title, vendor, amount, currency, date }) => ({ _id, title, vendor, amount, currency, date: keyOf(date) });

const describe = (why, old) => `${why === 'number' ? 'Same bill number as' : 'Looks like'} "${old.title}"${old.vendor ? ` from ${old.vendor}` : ''}, ${money(old.amount, old.currency)}, ${showDay(keyOf(old.date))}`;

// Bills and expenses that look like this one. It does not have to be saved yet.
async function doublesOf(owner, e) {
  const day = keyOf(e.date || new Date());
  const near = { amount: e.amount, date: { $gte: new Date(addDays(day, -DOUBLE_DAYS)), $lte: new Date(`${addDays(day, DOUBLE_DAYS)}T23:59:59Z`) } };
  const rows = await Expense.find({ owner, ...NORMAL, ...(e._id && { _id: { $ne: e._id } }), $or: [near, ...(numberOf(e) ? [{ billNumber: { $nin: ['', null] } }] : [])] }).select(FIELDS).sort('-date').lean();
  return rows.map((old) => [doubleOf({ ...e, date: day }, old), old]).filter(([why]) => why).map(([why, old]) => ({ ...short(old), why: describe(why, old) }));
}

// Everything that is worth a second look, newest first: [{ ...expense, reasons: [text] }]
async function secondLooks(owner, { until } = {}) {
  const today = todayKey();
  const since = addDays(today, -LOOK_BACK);
  const [all, { usdToPkrRate }] = await Promise.all([Expense.find({ owner, ...NORMAL, date: { $gte: new Date(addDays(today, -730)) } }).select(FIELDS).lean(), getCurrencySetting(owner)]);
  all.sort(older);
  const pkr = (e) => toPKR(e.amount, e.currency || 'PKR', usdToPkrRate);
  const group = (keyFor) => { const map = new Map(); all.forEach((e, i) => { const key = keyFor(e); if (key) map.set(key, [...(map.get(key) || []), { e, i }]); }); return map; };
  const [amounts, numbers, suppliers] = [group((e) => `${e.amount} ${e.currency}`), group(numberOf), group(supplierOf)];
  return all.flatMap((e, i) => {
    const day = keyOf(e.date);
    if (e.looked?.about === 'all' || day < since || (until && day > until)) return [];
    const reasons = [];
    let twice = false;
    const before = (map, key) => (map.get(key) || []).filter((x) => x.i < i).map((x) => x.e);
    if (e.looked?.about !== 'double') {
      const same = new Set([...before(numbers, numberOf(e)), ...before(amounts, `${e.amount} ${e.currency}`).reverse()]);
      for (const old of same) { const why = doubleOf(e, old); if (why) { reasons.push(describe(why, old)); twice = true; break; } }
    }
    const usual = before(suppliers, supplierOf(e)).map(pkr).sort((a, b) => a - b);
    if (usual.length >= ENOUGH) {
      const middle = (usual[Math.floor((usual.length - 1) / 2)] + usual[Math.ceil((usual.length - 1) / 2)]) / 2;
      if (pkr(e) > FAR_ABOVE * middle && pkr(e) > usual[usual.length - 1]) reasons.push(`Far above the usual ${money(middle, 'PKR')} for ${e.vendor}`);
    }
    if (day > today) reasons.push(`Dated in the future, ${showDay(day)}`);
    if (pkr(e) >= LARGE && !e.link) reasons.push(`No receipt or bill linked, and it is ${money(LARGE, 'PKR')} or more`);
    return reasons.length ? [{ ...e, reasons, twice }] : [];
  }).sort((a, b) => b.date - a.date);
}

// After a bill or expense was saved. Whoever saw the warning and said it is another one is not told again.
async function noteDouble(expense, user, sure) {
  const e = expense.toObject ? expense.toObject() : expense;
  if (e.origin || e.category === 'salary' || !(await doublesOf(e.owner, e)).length) return;
  if (sure) await Expense.updateOne({ _id: e._id }, { $set: { looked: { by: user._id, at: new Date(), about: 'double', twice: true } } });
  else emitEvent('accounts.bill.double', { owner: e.owner, actor: user?._id, record: { kind: 'bill', id: e._id, label: e.title }, data: { supplier: e.vendor, category: e.category, amount: e.amount, currency: e.currency, dueDate: e.dueDate }, people: { recorder: e.createdBy } });
}

async function isRight(owner, id, user) {
  const found = (await secondLooks(owner)).find((e) => String(e._id) === String(id));
  const saved = found && (await Expense.updateOne({ _id: id, owner, 'looked.about': { $ne: 'all' } }, { $set: { looked: { by: user._id, at: new Date(), about: 'all', twice: found.twice || !!found.looked?.twice } } }));
  return !!saved?.modifiedCount;
}
const noteDoubleLater = (...args) => noteDouble(...args).catch((err) => console.error('Checking for a double bill:', err));

module.exports = { doubleOf, doublesOf, isRight, noteDoubleLater, secondLooks };
