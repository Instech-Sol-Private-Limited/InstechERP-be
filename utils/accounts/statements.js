// How a bank account compares with the statements of the bank. Everything is read from the rows of the statements and
// the records themselves, so a record that changes later changes the answer too.
const BankLine = require('../../models/BankLine');
const BankStatement = require('../../models/BankStatement');
const MoneyAccount = require('../../models/MoneyAccount');
const { addDays } = require('../calendar');
const { convert, getCurrencySetting } = require('../currency');
const { fail } = require('../hr/access');
const { balanceOf, cents, movements, unassigned } = require('./ledger');
const { SUGGEST_DAYS, clearMatches, holds, sameAmount, suggestions } = require('./matching');

const keyOf = (r) => `${r.kind}:${r.id}`;
const IN_ORDER = { day: 1, place: 1 };

// What the bank says at the end of a day: { balance }, null when it does not show one, or nothing when no statement
// covers that day. Two statements with quiet days in between join when the balance is still the same.
async function bankAt(account, day) {
  const [last, next, over] = await Promise.all([
    BankLine.findOne({ account, day: { $lte: day } }).sort({ day: -1, place: -1 }).lean(),
    BankLine.findOne({ account, day: { $gt: day } }).sort(IN_ORDER).lean(),
    BankStatement.find({ account, from: { $lte: day }, until: { $gte: day } }).lean(),
  ]);
  if (over.length) return { balance: last?.balance ?? over.find((s) => s.until === day && s.balance !== null)?.balance ?? null };
  const joins = last && next && last.balance !== null && next.balance !== null && cents(next.balance - next.amount) === last.balance;
  return joins ? { balance: last.balance } : null;
}

// Rows and records of one account, and what belongs together.
async function compare(owner, account) {
  const [lines, statements, { usdToPkrRate: rate }] = await Promise.all([
    BankLine.find({ account: account._id, day: { $gte: account.openingDate } }).sort(IN_ORDER).lean(),
    BankStatement.find({ account: account._id }).sort('-createdAt').populate('createdBy', 'name').lean(),
    getCurrencySetting(owner),
  ]);
  if (!statements.length) return { lines, statements, rate, open: [], records: [], taken: new Map() };
  const all = (await movements(owner, account, rate)).map((r) => ({ ...r, key: keyOf(r) }));
  const byKey = new Map(all.map((r) => [r.key, r]));
  const taken = new Map(); // key of a record -> the row it is behind
  const open = [];
  for (const line of lines) {
    if (holds(line, byKey, account.currency)) line.records.forEach((r) => taken.set(r.key, line));
    else if (!line.aside) open.push(line);
  }
  const from = [statements.map((s) => s.from).sort()[0], account.openingDate].sort()[1];
  const until = statements.map((s) => s.until).sort().pop();
  return { lines, statements, rate, all, byKey, taken, open, from, until, records: all.filter((r) => !taken.has(r.key) && r.day >= addDays(from, -SUGGEST_DAYS) && r.day <= addDays(until, SUGGEST_DAYS)) };
}

// Money on its way at the end of a day: written down before it reached the bank, or the other way around. The bank and
// the ERP may differ by this much without anything being wrong.
function onItsWay({ taken, byKey }, day) {
  let sum = 0;
  for (const [key, line] of taken) {
    const record = byKey.get(key);
    if ((record.day <= day) !== (line.day <= day)) sum += record.day <= day ? -record.amount : record.amount;
  }
  return cents(sum);
}

const MATCHED = 500; // the latest ones are enough to look at
async function checkOf(owner, account) {
  const found = await compare(owner, account);
  const { lines, statements, rate, all, byKey, taken, open, from, until, records } = found;
  if (!statements.length) return { account, uploads: [], from: null };
  const [bank, loose] = await Promise.all([bankAt(account._id, until), unassigned(owner)]);
  const sum = (list) => cents(list.reduce((s, r) => s + r.amount, 0));
  const book = balanceOf(account, all.filter((r) => r.day <= until));
  const toAccount = (r) => Math.sign(r.amount) * convert(Math.abs(r.amount), r.currency, account.currency, rate);
  const single = ({ kind, id, key, day, title, detail, amount, currency, estimated, how }) => ({ kind, id, key: key || `${kind}:${id}`, day, title, detail, amount, currency: how === 'link' ? currency : account.currency, estimated, how });
  const line = ({ _id, day, text, amount, aside, byErp, doneAt }) => ({ _id, day, text, amount, aside, byErp, doneAt });
  const only = records.filter((r) => r.day >= from && r.day <= until);
  const matched = lines.filter((l) => taken.get(l.records[0]?.key) === l).reverse();
  return {
    account, from, until, rate,
    uploads: statements.map(({ _id, name, from: first, until: end, added, createdBy, createdAt }) => ({ _id, name, from: first, until: end, added, by: createdBy?.name || '', at: createdAt })),
    bank: bank?.balance ?? null,
    book,
    off: bank?.balance == null ? null : cents(bank.balance - book),
    // The part of the difference that the open rows and records do not explain.
    rest: bank?.balance == null ? null : cents(bank.balance - book - sum(open) + sum(only) - onItsWay(found, until)),
    clear: clearMatches(open, records, account.currency).length,
    open: open.map((l) => ({ ...line(l), lost: l.records.length > 0, suggested: suggestions(l, records, loose, account, toAccount).map(single) })).reverse(),
    records: records.map((r) => ({ ...single(r), inside: r.day >= from && r.day <= until })),
    matchedCount: matched.length,
    matched: matched.slice(0, MATCHED).map((l) => ({ ...line(l), records: l.records.map((r) => single(byKey.get(r.key))) })),
    aside: lines.filter((l) => l.aside).reverse().map(line),
  };
}

const done = (user, more) => ({ $set: { doneBy: user._id, doneAt: new Date(), byErp: false, ...more } });
const taken409 = (err) => { throw err.code === 11000 ? fail(409, 'One of these is already matched with another row. Refresh and look again.') : err; };

// A match that no longer holds lets go of its records, so that another row can have them.
const release = (open, keys, line) => BankLine.updateMany({ _id: { $in: open.filter((l) => String(l._id) !== String(line._id) && l.records.some((r) => keys.includes(r.key))).map((l) => l._id) } }, { $set: { records: [] } });

// Matches the rows with one clear record. Says how many.
async function matchClear(owner, account, user) {
  const { open, records } = await compare(owner, account);
  const clear = clearMatches(open, records, account.currency);
  if (!clear.length) return 0;
  await release(open, clear.map(([, r]) => r.key), {});
  const ops = clear.map(([line, r]) => ({ updateOne: { filter: { _id: line._id, aside: '', keepOpen: false, records: { $size: 0 } }, update: done(user, { byErp: true, records: [{ kind: r.kind, id: r.id, key: r.key }] }) } }));
  // Somebody else may match one of them at the same moment. The others still count.
  const result = await BankLine.bulkWrite(ops, { ordered: false }).catch((err) => { if (err.code === 11000) return err.result; throw err; });
  return result.modifiedCount;
}

async function matchLine(owner, account, line, wanted, user) {
  const keys = [...new Set((Array.isArray(wanted) ? wanted : []).map((r) => `${r?.kind}:${r?.id}`))];
  if (!keys.length || keys.length > 100) throw fail(400, 'Choose the record it belongs to.');
  const { byKey, taken, open } = await compare(owner, account);
  if (line.aside || (line.records.length && !open.some((l) => String(l._id) === String(line._id)))) throw fail(409, 'This row is already done. Undo it first.');
  const records = keys.map((key) => byKey.get(key));
  if (!records.every(Boolean)) throw fail(404, 'One of the records is not in this account any more. Refresh and look again.');
  if (keys.some((key) => taken.has(key))) throw fail(409, 'One of these is already matched with another row. Refresh and look again.');
  if (records.some((r) => r.estimated)) throw fail(409, `Enter the amount in ${account.currency} first, as the bank shows it.`);
  const sum = cents(records.reduce((s, r) => s + r.amount, 0));
  if (!sameAmount(sum, line.amount, account.currency)) throw fail(400, `The bank has ${line.amount.toLocaleString('en-US')} ${account.currency}, but this is ${sum.toLocaleString('en-US')}.`);
  await release(open, keys, line);
  const saved = await BankLine.updateOne({ _id: line._id, aside: '', 'records.key': line.records.length ? line.records[0].key : { $exists: false } }, done(user, { records: records.map((r) => ({ kind: r.kind, id: r.id, key: r.key })) })).catch(taken409);
  if (!saved.modifiedCount) throw fail(409, 'This row has just changed. Refresh and look again.');
}

// The accounts that have statements, for one day at the end of a month. `balance` is what the ERP should have then, and
// null when the statement does not show it.
async function checkedAt(owner, day) {
  const ids = await BankStatement.distinct('account', { owner, from: { $lte: day } });
  const accounts = await MoneyAccount.find({ _id: { $in: ids }, owner, archived: false, openingDate: { $lte: day } }).sort('createdAt').lean();
  return Promise.all(accounts.map(async (account) => {
    const [bank, found] = await Promise.all([bankAt(account._id, day), compare(owner, account)]);
    return { _id: account._id, name: account.name, covered: !!bank, balance: bank?.balance == null ? null : cents(bank.balance - onItsWay(found, day)), until: found.until, open: found.open.filter((l) => l.day <= day).length };
  }));
}

module.exports = { bankAt, checkOf, checkedAt, compare, done, matchClear, matchLine };
