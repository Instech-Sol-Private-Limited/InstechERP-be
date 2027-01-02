// Invoices to clients. A payment on an invoice is an ordinary project payment that points to it.
const express = require('express');
const Invoice = require('../../models/Invoice');
const Payment = require('../../models/Payment');
const Project = require('../../models/Project');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, pick, route } = require('../../utils/accounts/access');
const { membersOf, readAccount, readDay } = require('../../utils/accounts/ledger');
const { giveNumber, invoiceEvent, withPayments } = require('../../utils/accounts/invoices');
const { startRepeat } = require('../../utils/accounts/repeats');
const { assertOpen } = require('../../utils/accounts/periods');
const { settingsFor } = require('../../utils/accounts/settings');
const { addDays, isDateKey, todayKey } = require('../../utils/calendar');
const { getCurrencySetting } = require('../../utils/currency');
const { recalcProjectFinancials } = require('../../utils/projectOps');

const router = express.Router();
router.use(protect, accountsOnly);

const FIELDS = ['project', 'clientName', 'clientEmail', 'clientAddress', 'currency', 'issueDate', 'dueDate', 'lines', 'discount', 'taxPercent', 'note'];

async function read(req, invoice) {
  const data = pick(req.body, FIELDS);
  if (data.project && !(await Project.exists({ _id: data.project, user: { $in: await membersOf(req.companyOwnerId) } }))) throw fail(404, 'Project not found.');
  if (Array.isArray(data.lines)) data.lines = data.lines.map((l) => pick(l, ['text', 'quantity', 'price']));
  invoice.set(data);
  if (!isDateKey(invoice.issueDate) || !isDateKey(invoice.dueDate)) throw fail(400, 'Choose the date and the due date.');
  if (invoice.dueDate < invoice.issueDate) throw fail(400, 'The due date is before the date of the invoice.');
  return invoice;
}
const find = async (req, status) => {
  const invoice = await Invoice.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!invoice) throw fail(404, 'Invoice not found.');
  if (status && invoice.status !== status) throw fail(409, invoice.status === 'void' ? 'This invoice is void.' : status === 'draft' ? 'This invoice has been sent. Void it and make a new one to change it.' : 'Send the invoice first.');
  return invoice;
};

router.get('/', route(async (req) => {
  const [rows, projects, settings] = await Promise.all([
    Invoice.find({ owner: req.companyOwnerId }).populate('project', 'name').populate('reminders.by', 'name').sort('-issueDate -createdAt').lean(),
    Project.find({ user: { $in: await membersOf(req.companyOwnerId) } }).select('name clientName clientEmail currency platform type hourlyRate fixedAmount taxPercent status').sort('name').lean(),
    settingsFor(req.companyOwnerId),
  ]);
  return { invoices: await withPayments(req.companyOwnerId, rows), projects, company: settings.company, invoiceDays: settings.invoiceDays };
}));

router.post('/', route(async (req) => {
  const invoice = await read(req, new Invoice({ owner: req.companyOwnerId, createdBy: req.user._id }));
  await invoice.save();
  await startRepeat('invoice', invoice, req.body.repeats, req.user);
  return { _id: invoice._id };
}, 201));

router.patch('/:id', route(async (req) => {
  const invoice = await read(req, await find(req, 'draft'));
  await invoice.save();
  await startRepeat('invoice', invoice, req.body.repeats, req.user);
  return null;
}));

router.delete('/:id', route(async (req) => {
  await (await find(req, 'draft')).deleteOne();
  return null;
}));

// Gives the invoice its number. The invoice itself is sent by the person, as a PDF.
router.post('/:id/send', route(async (req) => {
  const draft = await find(req, 'draft');
  if (!(draft.total > 0)) throw fail(400, 'The total is 0. Add a price first.');
  await assertOpen(req.companyOwnerId, draft.issueDate);
  const { invoicePrefix } = await settingsFor(req.companyOwnerId);
  const sent = await giveNumber(draft, invoicePrefix);
  if (!sent) throw fail(409, 'This invoice has just changed. Refresh and look again.');
  invoiceEvent('sent', sent, req.user);
  return { number: sent.number };
}));

router.post('/:id/reminder', route(async (req) => {
  await find(req, 'sent');
  await Invoice.updateOne({ _id: req.params.id }, { $push: { reminders: { at: new Date(), by: req.user._id, note: String(req.body.note || '').trim().slice(0, 300) } } });
  return null;
}));

router.post('/:id/void', route(async (req) => {
  const invoice = await find(req, 'sent');
  const reason = String(req.body.reason || '').trim();
  if (!reason) throw fail(400, 'Say why it is void.');
  if (await Payment.exists({ invoice: invoice._id })) throw fail(409, 'There are payments on this invoice. Delete them on the project page first.');
  await assertOpen(req.companyOwnerId, invoice.issueDate);
  invoice.set({ status: 'void', voidReason: reason });
  await invoice.save();
  return null;
}));

// `amount` is in the invoice's currency: how much of it this payment covers, before any fee or tax held back.
router.post('/:id/payments', route(async (req) => {
  const invoice = await find(req, 'sent');
  const { left } = (await withPayments(req.companyOwnerId, [invoice.toObject()]))[0];
  const [amount, fee, tax] = ['amount', 'feeAmount', 'taxAmount'].map((k) => Number(req.body[k] || 0));
  if (!(amount > 0)) throw fail(400, 'Enter the amount.');
  if (![fee, tax].every((n) => n >= 0) || fee + tax > amount) throw fail(400, 'The fee and tax cannot be more than the amount.');
  if (amount > left + 0.005) throw fail(400, left > 0 ? `Only ${left} ${invoice.currency} is left on this invoice.` : 'This invoice is already paid.');
  const date = readDay(req.body.date);
  await assertOpen(req.companyOwnerId, date);
  const [project, setting, where] = await Promise.all([
    Project.findOne({ _id: invoice.project, user: { $in: await membersOf(req.companyOwnerId) } }).lean(),
    getCurrencySetting(req.companyOwnerId),
    readAccount(req.companyOwnerId, req.body, invoice.currency),
  ]);
  if (!project) throw fail(404, 'The project of this invoice no longer exists.');
  const payment = await Payment.create({ user: project.user, project: project._id, invoice: invoice._id, currency: invoice.currency, exchangeRateSnapshot: setting.usdToPkrRate, amount, feeAmount: fee, taxAmount: tax, netAmount: amount - fee - tax, status: 'received', paymentMethod: String(req.body.paymentMethod || '').slice(0, 80), date: new Date(date), note: String(req.body.note || '').trim() || `Invoice ${invoice.number}`, ...where });
  await recalcProjectFinancials(project._id, req.companyOwnerId);
  if (amount >= left - 0.005) invoiceEvent('paid', invoice, req.user);
  return { _id: payment._id };
}, 201));

// A copy as a new draft, for work that is billed every month.
router.post('/:id/copy', route(async (req) => {
  const from = await find(req);
  const today = todayKey();
  const { invoiceDays } = await settingsFor(req.companyOwnerId);
  const copy = await Invoice.create({ ...pick(from.toObject(), FIELDS), issueDate: today, dueDate: addDays(today, invoiceDays), owner: req.companyOwnerId, createdBy: req.user._id });
  return { _id: copy._id };
}, 201));

module.exports = router;
