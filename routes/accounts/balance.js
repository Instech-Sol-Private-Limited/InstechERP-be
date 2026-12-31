// The balance sheet, the company's property, and money the owners put in or took out.
const express = require('express');
const CompanyAsset = require('../../models/CompanyAsset');
const Expense = require('../../models/Expense');
const MoneyAccount = require('../../models/MoneyAccount');
const MoneyTransfer = require('../../models/MoneyTransfer');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, pick, route } = require('../../utils/accounts/access');
const { boughtButMissing, worth } = require('../../utils/accounts/assets');
const { balanceSheet, gaps, monthEndBefore } = require('../../utils/accounts/balanceSheet');
const { readDay } = require('../../utils/accounts/ledger');
const { assertOpen } = require('../../utils/accounts/periods');
const { settingsFor } = require('../../utils/accounts/settings');
const { todayKey } = require('../../utils/calendar');
const { getCurrencySetting, toPKR } = require('../../utils/currency');

const router = express.Router();
router.use(protect, accountsOnly);

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const on = readDay(req.query.on || todayKey());
  const [sheet, before, { company }] = await Promise.all([balanceSheet(owner, on), balanceSheet(owner, monthEndBefore(on)), settingsFor(owner)]);
  return { sheet, before, company, gaps: sheet.final ? [] : await gaps(owner, on) };
}));

// ── Property ────────────────────────────────────────────────────────────────
router.get('/assets', route(async (req) => {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const [assets, missing, { usdToPkrRate }] = await Promise.all([CompanyAsset.find({ owner }).sort('-boughtOn').lean(), boughtButMissing(owner), getCurrencySetting(owner)]);
  return {
    assets: assets.map((a) => ({ ...a, worth: a.goneOn && a.goneOn <= today ? 0 : worth(a, today) })),
    missing: missing.map((e) => ({ _id: e._id, title: e.title, vendor: e.vendor, day: e.date.toISOString().slice(0, 10), amount: Math.round(toPKR(e.amount, e.currency || 'PKR', usdToPkrRate)) })),
  };
}));

const FIELDS = ['name', 'kind', 'amount', 'boughtOn', 'months', 'goneOn', 'note'];
function read(req, asset) {
  const data = pick(req.body, FIELDS);
  if (data.goneOn === '') data.goneOn = null;
  if (asset.isNew || data.boughtOn !== undefined) readDay(data.boughtOn, 'Choose when it was bought.');
  if (data.goneOn) readDay(data.goneOn);
  asset.set(data);
  if (asset.kind === 'deposit') asset.months = 0;
  if (asset.goneOn && asset.goneOn < asset.boughtOn) throw fail(400, 'It cannot be gone before it was bought.');
  return asset;
}
const purchase = async (req, id) => {
  const expense = await Expense.findOne({ _id: id, owner: req.companyOwnerId, category: 'equipment' });
  if (!expense) throw fail(404, 'This purchase no longer exists.');
  return expense;
};

router.post('/assets', route(async (req) => {
  const asset = read(req, new CompanyAsset({ owner: req.companyOwnerId, createdBy: req.user._id }));
  if (req.body.expense) {
    asset.expense = (await purchase(req, req.body.expense))._id;
    if (await CompanyAsset.exists({ expense: asset.expense })) throw fail(409, 'This purchase is already on the list.');
  }
  try {
    await asset.save();
  } catch (err) {
    throw err.code === 11000 ? fail(409, 'This purchase is already on the list.') : err;
  }
  return { _id: asset._id };
}, 201));

// Too small for the list, such as a mouse.
router.post('/assets/skip', route(async (req) => {
  await Expense.updateOne({ _id: (await purchase(req, req.body.expense))._id }, { $set: { notAsset: true } });
  return null;
}));

const findAsset = async (req) => {
  const asset = await CompanyAsset.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!asset) throw fail(404, 'Not found.');
  return asset;
};
router.patch('/assets/:id', route(async (req) => {
  await read(req, await findAsset(req)).save();
  return null;
}));
router.delete('/assets/:id', route(async (req) => {
  await (await findAsset(req)).deleteOne();
  return null;
}));

// ── Owner money ─────────────────────────────────────────────────────────────
router.get('/owner-money', route(async (req) => MoneyTransfer.find({ owner: req.companyOwnerId, purpose: 'owner' }).populate('from to', 'name currency').populate('createdBy', 'name').sort('-date -createdAt').lean()));

router.post('/owner-money', route(async (req) => {
  const { side, note, account } = req.body;
  const amount = Number(req.body.amount);
  if (!['in', 'out'].includes(side)) throw fail(400, 'Say whether the money went in or out.');
  if (!account) throw fail(400, 'Choose the bank account or cash box it went through.');
  if (!(amount > 0)) throw fail(400, 'Enter the amount.');
  const date = readDay(req.body.date);
  await assertOpen(req.companyOwnerId, date);
  const place = await MoneyAccount.findOne({ _id: account, owner: req.companyOwnerId, archived: false }).lean();
  if (!place) throw fail(404, 'Account not found.');
  if (date < place.openingDate) throw fail(400, `${place.name} is only used from ${place.openingDate}.`);
  await MoneyTransfer.create({ owner: req.companyOwnerId, createdBy: req.user._id, purpose: 'owner', date, note, ...(side === 'in' ? { to: place._id, amountIn: amount } : { from: place._id, amountOut: amount }) });
  return null;
}, 201));

router.delete('/owner-money/:id', route(async (req) => {
  const move = await MoneyTransfer.findOne({ _id: req.params.id, owner: req.companyOwnerId, purpose: 'owner' });
  if (!move) throw fail(404, 'Not found.');
  await assertOpen(req.companyOwnerId, move.date);
  await move.deleteOne();
  return null;
}));

module.exports = router;
