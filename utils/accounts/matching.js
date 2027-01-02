// Which row of a bank statement is which record in the ERP. Only looks at amounts and days, and saves nothing.
const AUTO_DAYS = 4; // the usual time a payment needs to show up
const SUGGEST_DAYS = 10; // a cheque, or a payment around a holiday
const ESTIMATE = 0.1; // how far the rate in Settings may be from the rate of the bank

const cents = (n) => Math.round(n * 100) / 100;
const apart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
// Rupees are often rounded when they are entered.
const sameAmount = (a, b, currency) => Math.abs(a - b) < (currency === 'PKR' ? 1 : 0.005);

const wordsOf = (text) => new Set(String(text || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
const shared = (line, record) => { const mine = wordsOf(line.text); return [...wordsOf(`${record.title} ${record.detail}`)].filter((w) => mine.has(w)).length; };

// A matched row whose records were deleted, changed or moved to another account since is open again.
function holds(line, byKey, currency) {
  const mine = line.records.map((r) => byKey.get(r.key));
  return mine.length > 0 && mine.every((r) => r && !r.estimated) && sameAmount(mine.reduce((s, r) => s + r.amount, 0), line.amount, currency);
}

// [line, record] where there is no doubt: one record with this amount within a few days, and no other row that wants it.
function clearMatches(lines, records, currency) {
  const sure = records.filter((r) => !r.estimated);
  const fits = (line, record) => apart(line.day, record.day) <= AUTO_DAYS && sameAmount(line.amount, record.amount, currency);
  return lines.filter((l) => !l.keepOpen && !l.records.length).flatMap((line) => {
    const found = sure.filter((r) => fits(line, r));
    return found.length === 1 && !lines.some((l) => l !== line && fits(l, found[0])) ? [[line, found[0]]] : [];
  });
}

// What a row may be, the likeliest first. `how`: match = it is in this account already, amount = it is, but only with
// an estimated amount, link = it is in the ERP without an account.
function suggestions(line, records, loose, account, toAccount) {
  const near = (r) => apart(line.day, r.day) <= SUGGEST_DAYS && Math.sign(r.amount) === Math.sign(line.amount);
  const about = (amount) => Math.abs(amount - line.amount) <= Math.abs(line.amount) * ESTIMATE;
  const found = [
    ...records.filter((r) => near(r) && (r.estimated ? about(r.amount) : sameAmount(r.amount, line.amount, account.currency))).map((r) => ({ ...r, how: r.estimated ? 'amount' : 'match' })),
    ...loose.filter((r) => near(r) && (r.currency === account.currency ? sameAmount(r.amount, line.amount, account.currency) : about(toAccount(r)))).map((r) => ({ ...r, how: 'link' })),
  ];
  return found.map((r) => ({ ...r, order: shared(line, r) * 3 - apart(line.day, r.day) - (r.how === 'match' ? 0 : 1) })).sort((a, b) => b.order - a.order).slice(0, 6).map(({ order, ...r }) => r);
}

const plain = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// Which of the rows are not there yet. The same day and amount is the same row when the balance after it is the same
// too. Without a balance the text decides, and two equal rows in one file stay two.
function newRows(rows, existing) {
  const groupOf = (r) => `${r.day} ${cents(r.amount)}`;
  const free = new Map();
  existing.forEach((r) => free.set(groupOf(r), [...(free.get(groupOf(r)) || []), r]));
  const sameText = (a, b) => plain(a.text) === plain(b.text);
  const known = new Set();
  for (const rule of [
    (a, b) => a.balance === b.balance && sameText(a, b),
    (a, b) => a.balance !== null && a.balance === b.balance,
    (a, b) => sameText(a, b) && (a.balance === null || b.balance === null),
  ]) {
    for (const row of rows) {
      const left = !known.has(row) && free.get(groupOf(row));
      const at = left ? left.findIndex((r) => rule(row, r)) : -1;
      if (at >= 0) { left.splice(at, 1); known.add(row); }
    }
  }
  const count = new Map();
  const keyOf = (r) => `${groupOf(r)} ${r.balance ?? ''} ${plain(r.text).slice(0, 200)}`;
  const next = (key) => { count.set(key, (count.get(key) || 0) + 1); return `${key} ${count.get(key)}`; };
  existing.forEach((r) => next(keyOf(r)));
  return rows.filter((r) => !known.has(r)).map((r) => ({ ...r, key: next(keyOf(r)) }));
}

// Oldest first. Many banks put the newest row at the top; the balances show it, also when all rows are of one day.
function inOrder(rows) {
  let turned = 0;
  rows.slice(1).forEach((row, i) => {
    const above = rows[i];
    if (above.day !== row.day) turned += above.day > row.day ? 1 : -1;
    else if (above.balance !== null && row.balance !== null) turned += (cents(row.balance + above.amount) === cents(above.balance) ? 1 : 0) - (cents(above.balance + row.amount) === cents(row.balance) ? 1 : 0);
  });
  return (turned > 0 ? [...rows].reverse() : [...rows]).sort((a, b) => a.day.localeCompare(b.day));
}

module.exports = { SUGGEST_DAYS, clearMatches, holds, inOrder, newRows, sameAmount, suggestions };
