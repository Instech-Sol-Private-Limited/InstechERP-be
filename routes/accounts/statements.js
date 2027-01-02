// The statement of the bank next to the ERP. The browser reads the file and sends its rows; nothing here changes money.
const express = require('express');
const { Types } = require('mongoose');
const BankLine = require('../../models/BankLine');
const BankStatement = require('../../models/BankStatement');
const MoneyAccount = require('../../models/MoneyAccount');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, route } = require('../../utils/accounts/access');
const { cents } = require('../../utils/accounts/ledger');
const { inOrder, newRows } = require('../../utils/accounts/matching');
const { checkOf, compare, done, matchClear, matchLine } = require('../../utils/accounts/statements');
const { isDateKey, todayKey } = require('../../utils/calendar');
const readJson = require('../../utils/security/json');

const router = express.Router();
router.use(protect, accountsOnly, readJson({ limit: '3mb' }));

const MOST_ROWS = 5000;
const COLUMNS = ['day', 'text', 'out', 'in', 'amount', 'side', 'balance'];

const accountOf = async (req) => {
  const account = await MoneyAccount.findOne({ _id: req.params.account, owner: req.companyOwnerId }).lean();
  if (!account) throw fail(404, 'Account not found.');
  if (account.kind === 'cash') throw fail(400, 'A cash box has no statement.');
  return account;
};
const lineOf = async (req) => {
  const line = await BankLine.findOne({ _id: req.params.id, account: req.params.account, owner: req.companyOwnerId }).lean();
  if (!line) throw fail(404, 'Row not found.');
  return line;
};

router.get('/:account', route(async (req) => checkOf(req.companyOwnerId, await accountOf(req))));

const number = (value) => (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e12 ? cents(value) : null);
function readRows(body) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) throw fail(400, 'No rows with a date and an amount were found. Check the columns.');
  if (rows.length > MOST_ROWS) throw fail(400, `This is more than ${MOST_ROWS.toLocaleString('en')} rows. Upload fewer months at once.`);
  return rows.map((r) => {
    const amount = number(r?.amount);
    if (!isDateKey(r?.day) || !amount) throw fail(400, 'A row has no date or amount. Check the columns.');
    if (r.day > todayKey()) throw fail(400, `A row is dated ${r.day}, which is in the future. Check the date column.`);
    return { day: r.day, amount, text: String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, 300), balance: number(r.balance) };
  });
}

router.post('/:account', route(async (req) => {
  const account = await accountOf(req);
  if (account.archived) throw fail(409, 'This account is not in use any more.');
  const all = readRows(req.body);
  const rows = inOrder(all.filter((r) => r.day >= account.openingDate));
  if (!rows.length) throw fail(400, `All rows are from before ${account.openingDate}, the day from which the ERP uses this account.`);
  const last = rows[rows.length - 1];
  const until = req.body.until || last.day;
  if (!isDateKey(until) || until < last.day || until > todayKey()) throw fail(400, 'The last day of the statement has to be between its last row and today.');
  const from = [account.openingDate, isDateKey(req.body.from) && req.body.from < rows[0].day ? req.body.from : rows[0].day].sort()[1];
  const ids = { owner: req.companyOwnerId, account: account._id };
  const existing = await BankLine.find({ ...ids, day: { $gte: rows[0].day, $lte: last.day } }).sort({ day: 1, place: 1 }).lean();
  const statement = new BankStatement({ ...ids, name: String(req.body.name || '').slice(0, 200), from, until, balance: last.balance ?? number(req.body.balance), createdBy: req.user._id });
  const fresh = newRows(rows, existing);
  const start = Date.now() * 1000;
  // Two clicks at once give the same keys, and the second of each is refused.
  await BankLine.insertMany(fresh.map((r, i) => ({ ...r, ...ids, statement: statement._id, place: start + i })), { ordered: false }).catch((err) => { if (err.code !== 11000) throw err; });
  statement.added = fresh.length ? await BankLine.countDocuments({ statement: statement._id }) : 0;
  const longer = !(await BankStatement.exists({ ...ids, from: { $lte: statement.from }, until: { $gte: until }, ...(statement.balance !== null && { balance: { $ne: null } }) }));
  if (statement.added || longer) await statement.save();
  if (req.body.columns) await MoneyAccount.updateOne({ _id: account._id }, { $set: { statementColumns: Object.fromEntries(COLUMNS.map((k) => [k, String(req.body.columns[k] || '').slice(0, 100)])) } });
  return { added: statement.added, known: rows.length - statement.added, early: all.length - rows.length, matched: statement.added ? await matchClear(req.companyOwnerId, account, req.user) : 0 };
}, 201));

// Only the newest one, because the rows that an overlapping one left out would be lost with an older one.
router.delete('/:account/uploads/:id', route(async (req) => {
  const account = await accountOf(req);
  const [newest] = await BankStatement.find({ account: account._id }).sort('-createdAt').limit(1);
  if (!Types.ObjectId.isValid(req.params.id) || !(await BankStatement.exists({ _id: req.params.id, account: account._id }))) throw fail(404, 'Statement not found.');
  if (String(newest._id) !== req.params.id) throw fail(409, 'Take the newest statement away first.');
  await newest.deleteOne();
  await BankLine.deleteMany({ statement: newest._id });
  return null;
}));

router.post('/:account/clear', route(async (req) => ({ matched: await matchClear(req.companyOwnerId, await accountOf(req), req.user) })));

router.put('/:account/lines/:id/match', route(async (req) => {
  const account = await accountOf(req);
  await matchLine(req.companyOwnerId, account, await lineOf(req), req.body.records, req.user);
  return null;
}));

router.put('/:account/lines/:id/aside', route(async (req) => {
  const account = await accountOf(req);
  const line = await lineOf(req);
  const reason = String(req.body.reason || '').trim().slice(0, 300);
  if (!reason) throw fail(400, 'Say why it needs no record.');
  const open = (await compare(req.companyOwnerId, account)).open.some((l) => String(l._id) === String(line._id));
  const saved = open && (await BankLine.updateOne({ _id: line._id, aside: '', updatedAt: line.updatedAt }, done(req.user, { aside: reason, records: [] })));
  if (!saved?.modifiedCount) throw fail(409, 'This row is already done. Refresh and look again.');
  return null;
}));

router.post('/:account/lines/:id/undo', route(async (req) => {
  await accountOf(req);
  const line = await lineOf(req);
  const saved = await BankLine.updateOne({ _id: line._id, $or: [{ aside: { $ne: '' } }, { 'records.0': { $exists: true } }] }, { $set: { aside: '', records: [], byErp: false, keepOpen: true, doneBy: null, doneAt: null } });
  if (!saved.modifiedCount) throw fail(409, 'This row is already open.');
  return null;
}));

module.exports = router;
