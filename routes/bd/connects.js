// Connects that were bought: BD sends each purchase to Accounts with its invoice, and Accounts logs it as an expense.
// An invoice is larger than other requests, so it is read here, after the sign-in.
const express = require('express');
const readJson = require('../../utils/security/json');
const BdInvoice = require('../../models/BdInvoice');
const BdMoney = require('../../models/BdMoney');
const Expense = require('../../models/Expense');
const { protect } = require('../../middleware/auth');
const { bdOnly, fail, mine, noPasswords, paymentsOnly, pick, readDay, route, runsAccounts, runsBd, same, settingsFor, worksInBd } = require('../../utils/bd/access');
const { readInvoice } = require('../../utils/bd/invoiceFile');
const { readAccount } = require('../../utils/accounts/ledger');
const { assertOpen } = require('../../utils/accounts/periods');
const { todayKey } = require('../../utils/calendar');
const { readLink } = require('../../utils/links');
const { tellDesk, tellUsers } = require('../../utils/notify');

const router = express.Router();
router.use(protect, paymentsOnly, readJson({ limit: '6mb' }));
const accountsWork = (req, res, next) => (runsAccounts(req.user) ? next() : next(fail(403, 'Accounts logs what was bought.')));

const scope = (req) => ({ kind: 'connects', ...(runsAccounts(req.user) ? { owner: req.companyOwnerId } : mine(req, 'by')) });
const find = async (req, ...states) => {
  const record = await BdMoney.findOne({ _id: req.params.id, ...scope(req) });
  if (!record) throw fail(404, 'Purchase not found, or it is not yours.');
  if (states.length && !states.includes(record.status)) throw fail(409, record.status === 'logged' ? 'Accounts has already logged this purchase.' : 'This purchase has just changed. Refresh and look again.');
  return record;
};
const names = (record) => `${record.connects ? `${record.connects} connects` : 'Connects'} for ${record.profile}`;
const mayEdit = (user, record) => record.status !== 'logged' && worksInBd(user) && (same(record.by, user) || runsBd(user));

router.get('/', route(async (req) => {
  const [settings, records] = await Promise.all([
    settingsFor(req.companyOwnerId),
    BdMoney.find(scope(req)).populate('by loggedBy', 'name').populate({ path: 'expense', select: 'account', populate: { path: 'account', select: 'name' } }).sort('-day -createdAt').lean(),
  ]);
  // Everybody picks from the cards that were used before, so that one card keeps one name.
  const cards = await BdMoney.distinct('card', { owner: req.companyOwnerId, card: { $nin: ['', null] } });
  const accounts = {};
  records.forEach((r) => { if (r.card && r.expense?.account && !accounts[r.card]) accounts[r.card] = r.expense.account._id; });
  const twin = (r) => r.status && records.some((o) => !same(o, r) && o.day === r.day && o.profile === r.profile && o.amount === r.amount);
  return {
    today: todayKey(), profiles: settings.profiles, cards,
    ...(runsAccounts(req.user) && { accounts }), // which account each card was paid from last time
    can: { add: worksInBd(req.user), log: runsAccounts(req.user) },
    records: records.map(({ expense, ...r }) => ({ ...r, twice: twin(r), edit: mayEdit(req.user, r), ...(runsAccounts(req.user) && { paidFrom: expense?.account?.name || '' }) })),
  };
}));

async function read(req, record) {
  const data = pick(req.body, ['profile', 'connects', 'amount', 'card', 'invoiceNumber', 'note']);
  if (data.connects === '') data.connects = null;
  if (req.body.day !== undefined) data.day = readDay(req.body.day, { past: true });
  if (req.body.invoiceLink !== undefined) data.invoiceLink = readLink(req.body.invoiceLink);
  noPasswords(data.note);
  if ([data.card, data.note].some((v) => /(?:\d[ -]?){12,}/.test(String(v || '')))) throw fail(400, 'Never write the whole card number. A name and the last 4 digits are enough.');
  record.set(data);
  if (!record.card) throw fail(400, 'Write which card it was paid with.');
  if (!record.connects) throw fail(400, 'Enter how many connects.');
  const used = await BdMoney.distinct('card', { owner: req.companyOwnerId });
  record.card = used.find((c) => c && c.toLowerCase() === record.card.toLowerCase()) || record.card;
  if (record.invoiceNumber && (await BdMoney.exists({ owner: req.companyOwnerId, kind: 'connects', invoiceNumber: record.invoiceNumber, _id: { $ne: record._id } }))) throw fail(409, `Invoice ${record.invoiceNumber} was already sent.`);
  const file = readInvoice(req.companyOwnerId, req.body.file);
  if (!file && !record.invoice && !record.invoiceLink) throw fail(400, 'Add the invoice, as a file or as a link.');
  const old = file ? record.invoice : null;
  if (file) record.invoice = file._id;
  await record.validate();
  if (file) await file.save();
  return old;
}

router.post('/', bdOnly, route(async (req) => {
  const record = new BdMoney({ owner: req.companyOwnerId, kind: 'connects', by: req.user._id, status: 'sent', day: todayKey() });
  await read(req, record);
  await record.save();
  await tellDesk(req.companyOwnerId, 'accounts', { title: `Connects to log: ${record.profile}`, message: `${names(record)}, $${record.amount} from ${record.card}, bought by ${req.user.name}.`, link: '/accounts?tab=connects' });
  return null;
}, 201));

// Correcting it also answers a question from Accounts. A line from before purchases went to Accounts stays as it is until it is sent.
router.patch('/:id', bdOnly, route(async (req) => {
  const record = await find(req, '', 'sent', 'question');
  if (!mayEdit(req.user, record)) throw fail(403, 'This is not your purchase.');
  const { status, updatedAt } = record;
  const old = await read(req, record);
  record.set({ status: 'sent', question: '' });
  const { _id, createdAt, updatedAt: now, ...values } = record.toObject();
  const saved = await BdMoney.updateOne({ _id: record._id, updatedAt, status }, { $set: values });
  if (!saved.modifiedCount) throw fail(409, 'This purchase has just changed. Refresh and look again.');
  if (old) await BdInvoice.deleteOne({ _id: old });
  if (status !== 'sent') await tellDesk(req.companyOwnerId, 'accounts', { title: `${status ? 'Corrected' : 'Connects to log'}: ${record.profile}`, message: `${names(record)}, $${record.amount} from ${record.card}.`, link: '/accounts?tab=connects' });
  return null;
}));

router.delete('/:id', bdOnly, route(async (req) => {
  const record = await find(req, '', 'sent', 'question');
  if (!mayEdit(req.user, record) || (!record.status && !runsBd(req.user))) throw fail(403, 'This is not your purchase.');
  if (!(await BdMoney.deleteOne({ _id: record._id, status: record.status })).deletedCount) throw fail(409, 'Accounts has just logged this purchase.');
  if (record.invoice) await BdInvoice.deleteOne({ _id: record.invoice });
  return null;
}));

router.get('/:id/invoice', async (req, res, next) => {
  try {
    const record = await find(req);
    const file = record.invoice && (await BdInvoice.findOne({ _id: record.invoice, owner: req.companyOwnerId }));
    if (!file) throw fail(404, 'There is no invoice file here.');
    res.set({ 'Content-Type': file.type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    res.send(file.data);
  } catch (err) { next(err); }
});

// ── Accounts ────────────────────────────────────────────────────────────────
router.post('/:id/log', accountsWork, route(async (req) => {
  const record = await find(req, 'sent');
  const day = readDay(req.body.day, { past: true }) || record.day;
  await assertOpen(req.companyOwnerId, day);
  const where = await readAccount(req.companyOwnerId, req.body, 'USD');
  const expense = new Expense({
    owner: req.companyOwnerId, createdBy: req.user._id, origin: 'connects', title: `Upwork: ${names(record)}`.slice(0, 120), category: 'marketing', vendor: 'Upwork',
    amount: record.amount, currency: 'USD', date: new Date(day), status: 'paid', paymentMethod: record.card, billNumber: record.invoiceNumber, link: record.invoiceLink, note: record.note, ...where,
  });
  await expense.validate();
  const claimed = await BdMoney.updateOne({ _id: record._id, status: 'sent', updatedAt: record.updatedAt }, { $set: { status: 'logged', expense: expense._id, loggedBy: req.user._id, loggedOn: todayKey(), question: '' } });
  if (!claimed.modifiedCount) throw fail(409, 'This purchase has just changed. Refresh and look again.');
  await expense.save();
  if (!same(record.by, req.user)) await tellUsers(req.companyOwnerId, [record.by], { title: `Logged by Accounts: ${record.profile}`, message: `${names(record)}, $${record.amount}.`, link: '/bd?tab=connects' });
  return null;
}));

router.post('/:id/ask', accountsWork, route(async (req) => {
  const record = await find(req, 'sent');
  const question = String(req.body.question || '').trim();
  if (!question) throw fail(400, 'Write what is missing or wrong.');
  record.set({ status: 'question', question });
  await record.save();
  await tellUsers(req.companyOwnerId, [record.by], { title: `Accounts asks about the connects for ${record.profile}`, message: question, link: '/bd?tab=connects' });
  return null;
}));

// Logged by mistake: the expense goes away again.
router.post('/:id/undo', accountsWork, route(async (req) => {
  const record = await find(req, 'logged');
  const expense = await Expense.findOne({ _id: record.expense, owner: req.companyOwnerId });
  if (expense) await assertOpen(req.companyOwnerId, expense.date);
  record.set({ status: 'sent', expense: null, loggedBy: null, loggedOn: null });
  await record.save();
  if (expense) await expense.deleteOne();
  return null;
}));

module.exports = router;
