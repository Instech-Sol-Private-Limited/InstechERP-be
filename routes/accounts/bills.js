// Suppliers and their bills. A bill is an expense that is still to be paid.
const express = require('express');
const Expense = require('../../models/Expense');
const Vendor = require('../../models/Vendor');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, finalSay, pick, route } = require('../../utils/accounts/access');
const { readAccount, readDay } = require('../../utils/accounts/ledger');
const { assertOpen } = require('../../utils/accounts/periods');
const { settingsFor } = require('../../utils/accounts/settings');
const { addDays, isDateKey, todayKey } = require('../../utils/calendar');
const { getCurrencySetting, toPKR } = require('../../utils/currency');
const { emitEvent } = require('../../utils/events');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect, accountsOnly);

const VENDOR_FIELDS = ['name', 'email', 'phone', 'taxNumber', 'filer', 'taxKind', 'payTo', 'payDays', 'note', 'archived'];
const BILL_FIELDS = ['title', 'category', 'amount', 'currency', 'date', 'dueDate', 'billNumber', 'supplier', 'link', 'note'];

const billEvent = (what, bill, user) => emitEvent(`accounts.bill.${what}`, { owner: bill.owner, actor: user._id, record: { kind: 'bill', id: bill._id, label: bill.title }, data: { supplier: bill.vendor, category: bill.category, amount: bill.amount, currency: bill.currency, dueDate: bill.dueDate }, people: { recorder: bill.createdBy } });

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const [bills, vendors, settings] = await Promise.all([
    Expense.find({ owner, origin: { $in: ['', null] }, category: { $ne: 'salary' }, $or: [{ status: 'pending' }, { status: 'paid', dueDate: { $ne: null }, date: { $gte: new Date(addDays(todayKey(), -365)) } }] }).populate('supplier', 'name payTo filer taxKind taxNumber').populate('createdBy approval.by', 'name').sort('dueDate date').lean(),
    Vendor.find({ owner }).sort('name').lean(),
    settingsFor(owner),
  ]);
  return { bills, vendors, withholdTax: settings.withholdTax, withholding: settings.withholding, billLimit: settings.billLimit };
}));

router.post('/vendors', route(async (req) => {
  const data = pick(req.body, VENDOR_FIELDS);
  if (await Vendor.exists({ owner: req.companyOwnerId, name: String(data.name || '').trim(), archived: false })) throw fail(409, 'There is already a supplier with this name.');
  const vendor = await Vendor.create({ ...data, owner: req.companyOwnerId });
  return { _id: vendor._id };
}, 201));

router.patch('/vendors/:id', route(async (req) => {
  const vendor = await Vendor.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!vendor) throw fail(404, 'Supplier not found.');
  vendor.set(pick(req.body, VENDOR_FIELDS));
  await vendor.save();
  return null;
}));

const find = async (req) => {
  const bill = await Expense.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!bill) throw fail(404, 'Bill not found.');
  if (bill.status !== 'pending') throw fail(409, 'This bill is already paid.');
  return bill;
};

async function read(req, bill) {
  const data = pick(req.body, BILL_FIELDS);
  for (const key of ['date', 'dueDate']) if (data[key] !== undefined && !isDateKey(data[key])) throw fail(400, key === 'date' ? 'Choose the date of the bill.' : 'Choose when it is due.');
  if (data.date) data.date = new Date(data.date);
  if (data.supplier !== undefined) {
    const vendor = data.supplier && (await Vendor.findOne({ _id: data.supplier, owner: req.companyOwnerId }).lean());
    if (data.supplier && !vendor) throw fail(404, 'Supplier not found.');
    data.supplier = vendor?._id || null;
    if (vendor) data.vendor = vendor.name;
  }
  bill.set(data);
  if (bill.category === 'salary') throw fail(400, 'Salaries go through Payroll.');
  if (!(bill.amount > 0)) throw fail(400, 'Enter the amount.');
  if (!bill.dueDate) throw fail(400, 'Choose when it is due.');
  // The same bill entered twice is the most common way to pay twice.
  if (bill.billNumber && bill.supplier && (await Expense.exists({ owner: req.companyOwnerId, supplier: bill.supplier, billNumber: bill.billNumber, _id: { $ne: bill._id } }))) throw fail(409, `Bill ${bill.billNumber} from this supplier is already entered.`);

  if (bill.isNew || ['amount', 'currency', 'supplier'].some((k) => bill.isModified(k)) || bill.approval.status === 'rejected') {
    const [{ billLimit }, { usdToPkrRate }] = await Promise.all([settingsFor(req.companyOwnerId), getCurrencySetting(req.companyOwnerId)]);
    const large = toPKR(bill.amount, bill.currency, usdToPkrRate) > billLimit;
    bill.approval = !large ? { status: 'none' } : hasFullAccess(req.user) ? { status: 'approved', by: req.user._id, at: new Date() } : { status: 'waiting' };
  }
  await assertOpen(req.companyOwnerId, bill.date);
  return bill;
}

router.post('/', route(async (req) => {
  const bill = await read(req, new Expense({ owner: req.companyOwnerId, createdBy: req.user._id, status: 'pending', date: new Date(todayKey()) }));
  await bill.save();
  billEvent('added', bill, req.user);
  if (bill.approval.status === 'waiting') billEvent('waiting', bill, req.user);
  return null;
}, 201));

router.patch('/:id', route(async (req) => {
  const bill = await find(req);
  const before = bill.approval.status;
  await assertOpen(req.companyOwnerId, bill.date);
  await read(req, bill);
  await bill.save();
  if (bill.approval.status === 'waiting' && before !== 'waiting') billEvent('waiting', bill, req.user);
  return null;
}));

router.delete('/:id', route(async (req) => {
  const bill = await find(req);
  await assertOpen(req.companyOwnerId, bill.date);
  await bill.deleteOne();
  return null;
}));

router.post('/:id/answer', finalSay, route(async (req) => {
  const { decision } = req.body;
  const comment = String(req.body.comment || '').trim();
  if (!['approved', 'rejected'].includes(decision)) throw fail(400, 'Choose an answer.');
  if (decision === 'rejected' && !comment) throw fail(400, 'Say why, so they know what to change.');
  const bill = await Expense.findOneAndUpdate({ _id: req.params.id, owner: req.companyOwnerId, status: 'pending', 'approval.status': 'waiting' }, { $set: { approval: { status: decision, by: req.user._id, at: new Date(), comment: comment.slice(0, 500) } } }, { new: true });
  if (!bill) throw fail(409, 'This bill is no longer waiting. Refresh and look again.');
  billEvent(decision, bill, req.user);
  return null;
}));

router.post('/:id/pay', route(async (req) => {
  const bill = await find(req);
  if (['waiting', 'rejected'].includes(bill.approval?.status)) throw fail(409, bill.approval.status === 'waiting' ? 'This bill is still waiting for approval.' : 'This bill was not approved.');
  const paidOn = readDay(req.body.paidOn, 'Choose when it was paid.');
  const taxWithheld = Math.round(Number(req.body.taxWithheld || 0) * 100) / 100;
  if (!(taxWithheld >= 0) || taxWithheld >= bill.amount) throw fail(400, 'The tax held back must be less than the bill.');
  await assertOpen(req.companyOwnerId, paidOn, bill.date);
  const where = await readAccount(req.companyOwnerId, req.body, bill.currency);
  const paid = await Expense.findOneAndUpdate({ _id: bill._id, status: 'pending', 'approval.status': { $nin: ['waiting', 'rejected'] } }, { $set: { status: 'paid', paidOn, taxWithheld, paymentMethod: String(req.body.paymentMethod || 'Bank Transfer').slice(0, 80), ...where } }, { new: true });
  if (!paid) throw fail(409, 'This bill has just changed. Refresh and look again.');
  billEvent('paid', paid, req.user);
  return null;
}));

module.exports = router;
