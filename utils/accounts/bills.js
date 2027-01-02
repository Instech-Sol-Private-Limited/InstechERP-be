// What every new bill goes through, typed in or made by the ERP.
const { getCurrencySetting, toPKR } = require('../currency');
const { emitEvent } = require('../events');
const { hasFullAccess } = require('../roles');
const { settingsFor } = require('./settings');

const billEvent = (what, bill, user) => emitEvent(`accounts.bill.${what}`, { owner: bill.owner, actor: user?._id, record: { kind: 'bill', id: bill._id, label: bill.title }, data: { supplier: bill.vendor, category: bill.category, amount: bill.amount, currency: bill.currency, dueDate: bill.dueDate }, people: { recorder: bill.createdBy } });

// Without a user the ERP makes it, and then a large one always waits for a yes.
async function approvalFor(bill, user) {
  const [{ billLimit }, { usdToPkrRate }] = await Promise.all([settingsFor(bill.owner), getCurrencySetting(bill.owner)]);
  if (toPKR(bill.amount, bill.currency, usdToPkrRate) <= billLimit) return { status: 'none' };
  return user && hasFullAccess(user) ? { status: 'approved', by: user._id, at: new Date() } : { status: 'waiting' };
}

module.exports = { approvalFor, billEvent };
