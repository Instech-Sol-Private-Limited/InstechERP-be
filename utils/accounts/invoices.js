const Invoice = require('../../models/Invoice');
const Payment = require('../../models/Payment');
const { convert, getCurrencySetting } = require('../currency');
const { todayKey } = require('../calendar');
const { emitEvent } = require('../events');
const { cents } = require('./ledger');

// Adds what was paid, what is left, and `state`: draft, sent, part_paid, overdue, paid or void.
async function withPayments(owner, invoices) {
  const [payments, setting] = await Promise.all([
    Payment.find({ invoice: { $in: invoices.map((i) => i._id) }, status: 'received' }).select('invoice amount currency date paymentMethod feeAmount taxAmount netAmount').sort('date').lean(),
    getCurrencySetting(owner),
  ]);
  const today = todayKey();
  return invoices.map((i) => {
    const mine = payments.filter((p) => String(p.invoice) === String(i._id));
    const paid = cents(mine.reduce((s, p) => s + convert(p.amount, p.currency, i.currency, setting.usdToPkrRate), 0));
    const left = cents(Math.max(i.total - paid, 0));
    const open = i.status === 'sent' && left > 0;
    const state = i.status !== 'sent' ? i.status : !open ? 'paid' : i.dueDate < today ? 'overdue' : paid > 0 ? 'part_paid' : 'sent';
    return { ...i, paid, left: i.status === 'void' ? 0 : left, state, payments: mine, paidOn: state === 'paid' && mine.length ? mine[mine.length - 1].date.toISOString().slice(0, 10) : null };
  });
}

// The next number for this year, such as INV-2026-0007. Two people sending at once cannot get the same one.
async function giveNumber(invoice, prefix) {
  const year = Number(invoice.issueDate.slice(0, 4));
  for (let tries = 0; tries < 5; tries += 1) {
    const last = await Invoice.findOne({ owner: invoice.owner, serial: { $gte: year * 100000, $lt: (year + 1) * 100000 } }).sort('-serial').select('serial').lean();
    const serial = (last?.serial || year * 100000) + 1;
    try {
      const sent = await Invoice.findOneAndUpdate(
        { _id: invoice._id, status: 'draft' },
        { $set: { serial, number: `${prefix ? `${prefix}-` : ''}${year}-${String(serial % 100000).padStart(4, '0')}`, status: 'sent', sentAt: new Date() } },
        { new: true },
      );
      return sent;
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  return null;
}

const describe = (i) => ({ record: { kind: 'invoice', id: i._id, label: i.number || i.clientName, link: `/accounts?tab=invoices&open=${i._id}` }, data: { client: i.clientName, amount: i.total, currency: i.currency, dueDate: i.dueDate } });
const invoiceEvent = (what, invoice, user) => emitEvent(`accounts.invoice.${what}`, { owner: invoice.owner, actor: user?._id, ...describe(invoice) });

module.exports = { describe, giveNumber, invoiceEvent, withPayments };
