// Loans the company took: from a bank, an owner or somebody else. Accounts prepares them, the Operations Manager
// approves, and every payment is split into the loan itself and the interest.
const express = require('express');
const CompanyLoan = require('../../models/CompanyLoan');
const Expense = require('../../models/Expense');
const MoneyAccount = require('../../models/MoneyAccount');
const MoneyTransfer = require('../../models/MoneyTransfer');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, finalSay, pick, route } = require('../../utils/accounts/access');
const { borrowedOf, following, interestOf } = require('../../utils/accounts/borrowing');
const { cents, readAccount, readDay } = require('../../utils/accounts/ledger');
const { assertOpen } = require('../../utils/accounts/periods');
const { isDateKey } = require('../../utils/calendar');
const { emitEvent } = require('../../utils/events');
const { readLink } = require('../../utils/links');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect, accountsOnly);

const loanEvent = (what, loan, user) => emitEvent(`accounts.borrowed.${what}`, { owner: loan.owner, actor: user._id, record: { kind: 'borrowed', id: loan._id, label: loan.lender }, data: { dueDate: loan.dueOn }, people: { preparer: loan.createdBy } });

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const [loans, active] = await Promise.all([
    CompanyLoan.find({ owner }).populate('createdBy decidedBy', 'name').sort('-createdAt').lean(),
    borrowedOf(owner),
  ]);
  const state = new Map(active.map((l) => [String(l._id), l]));
  return loans.map((l) => {
    const now = state.get(String(l._id));
    if (!now) return { ...l, left: l.status === 'rejected' ? 0 : l.amount, payments: [], late: false, next: null, lastOn: null };
    return { ...l, left: now.left, late: now.late, payments: now.payments, next: now.coming[0] || null, lastOn: now.coming.at(-1)?.due || null, interestNow: interestOf(now.left, l.rate) };
  });
}));

const FIELDS = ['lender', 'kind', 'currency', 'amount', 'opening', 'startedOn', 'rate', 'plan', 'instalment', 'dueOn', 'link', 'note'];
// Once the money is in, only what is agreed about repaying it can still change.
const LATER = ['rate', 'plan', 'instalment', 'dueOn', 'link', 'note'];

function read(req, loan, left) {
  const data = pick(req.body, loan.status === 'active' ? LATER : FIELDS);
  for (const key of ['dueOn', 'startedOn']) if (data[key] === '') data[key] = null;
  if (data.link !== undefined) data.link = readLink(data.link);
  if (data.dueOn && !isDateKey(data.dueOn)) throw fail(400, 'Choose when it is due.');
  loan.set(data);
  if (loan.plan === 'open') loan.dueOn = null;
  else if (!loan.dueOn && (left ?? 1) > 0) throw fail(400, loan.plan === 'monthly' ? 'Choose when the next payment is due.' : 'Choose when it has to be repaid.');
  if (loan.plan !== 'monthly') loan.instalment = 0;
  else if ((left ?? 1) > 0 && loan.instalment <= interestOf(left ?? loan.amount, loan.rate)) throw fail(400, 'The monthly payment does not cover the interest, so the loan would never be repaid.');
  if (loan.isModified('dueOn') && loan.dueOn) loan.dueDay = Number(loan.dueOn.slice(8));
  if (loan.status !== 'active') {
    if (loan.opening) readDay(loan.startedOn, 'Choose on which day this much was left.');
    else loan.startedOn = null;
  }
}

const find = async (req, ...statuses) => {
  const loan = await CompanyLoan.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!loan) throw fail(404, 'Not found.');
  if (!statuses.includes(loan.status)) throw fail(409, 'This has just changed. Refresh and look again.');
  return loan;
};
const current = async (loan) => (await borrowedOf(loan.owner)).find((l) => String(l._id) === String(loan._id));
// The money of a loan from before the ERP is long in, so approving it is enough.
const approve = (loan, user) => loan.set({ status: loan.opening ? 'active' : 'approved', decidedBy: user._id, decidedAt: new Date() });

router.post('/', route(async (req) => {
  const loan = new CompanyLoan({ owner: req.companyOwnerId, createdBy: req.user._id });
  read(req, loan);
  if (hasFullAccess(req.user)) approve(loan, req.user);
  await loan.save();
  loanEvent(loan.status === 'waiting' ? 'waiting' : 'approved', loan, req.user);
  return null;
}, 201));

router.patch('/:id', route(async (req) => {
  const loan = await find(req, 'waiting', 'rejected', 'active');
  const again = loan.status === 'rejected';
  read(req, loan, loan.status === 'active' ? (await current(loan))?.left : undefined);
  if (again) loan.status = 'waiting';
  await loan.save();
  if (again) loanEvent('waiting', loan, req.user);
  return null;
}));

router.post('/:id/answer', finalSay, route(async (req) => {
  const { decision } = req.body;
  const comment = String(req.body.comment || '').trim();
  if (!['approved', 'rejected'].includes(decision)) throw fail(400, 'Choose an answer.');
  if (decision === 'rejected' && !comment) throw fail(400, 'Say why, so they know what to change.');
  const loan = await find(req, 'waiting');
  if (decision === 'approved') approve(loan, req.user);
  else loan.set({ status: 'rejected', decidedBy: req.user._id, decidedAt: new Date() });
  loan.comment = comment;
  await loan.save();
  loanEvent(decision, loan, req.user);
  return null;
}));

const readPlace = async (req, currency, day) => {
  if (!req.body.account) throw fail(400, 'Choose the bank account or cash box it went through.');
  const where = await readAccount(req.companyOwnerId, req.body, currency);
  const { name, openingDate } = await MoneyAccount.findById(where.account).select('name openingDate').lean();
  if (day < openingDate) throw fail(400, `${name} is only used from ${openingDate}.`);
  return where;
};

// The money came in. It is no income, because it has to go back.
router.post('/:id/receive', route(async (req) => {
  const loan = await find(req, 'approved');
  const day = readDay(req.body.day);
  await assertOpen(req.companyOwnerId, day);
  const where = await readPlace(req, loan.currency, day);
  const move = new MoneyTransfer({ owner: loan.owner, createdBy: req.user._id, purpose: 'loan', borrowed: loan._id, date: day, to: where.account, amountIn: where.accountAmount ?? loan.amount });
  await move.validate();
  const done = await CompanyLoan.updateOne({ _id: loan._id, status: 'approved' }, { $set: { status: 'active', startedOn: day } });
  if (!done.modifiedCount) throw fail(409, 'This has just changed. Refresh and look again.');
  await move.save();
  return null;
}));

const readMoney = (value, what) => {
  const amount = cents(Number(value || 0));
  if (!Number.isFinite(amount) || amount < 0) throw fail(400, `Enter ${what}.`);
  return amount;
};

router.post('/:id/pay', route(async (req) => {
  const loan = await find(req, 'active');
  const day = readDay(req.body.day);
  const { left, payments } = (await current(loan)) || {};
  const [value, interest] = [readMoney(req.body.principal, 'how much of the loan was repaid'), readMoney(req.body.interest, 'the interest')];
  const total = cents(value + interest);
  if (!total) throw fail(400, 'Enter the amount.');
  if (left === undefined || value > left) throw fail(400, `Only ${loan.currency} ${(left || 0).toLocaleString('en-US')} of the loan is left. Put the rest under interest.`);
  if (day < loan.startedOn) throw fail(400, 'This is before the loan started.');
  if (payments.length && day < payments.at(-1).date) throw fail(400, 'There is already a later payment. Enter payments in their order.');
  await assertOpen(req.companyOwnerId, day);
  const where = await readPlace(req, loan.currency, day);
  // An account in another currency shows one amount for both parts.
  const paid = where.accountAmount ?? total;
  const main = cents((paid * value) / total);
  const base = { owner: loan.owner, createdBy: req.user._id };
  const note = String(req.body.note || '').trim();
  const expense = interest ? new Expense({ ...base, title: `Loan interest: ${loan.lender}`.slice(0, 120), category: 'interest', vendor: loan.lender, amount: interest, currency: loan.currency, date: new Date(day), paidOn: day, status: 'paid', origin: 'company_loan', account: where.account, accountAmount: where.accountAmount === null ? null : cents(paid - main) }) : null;
  const move = new MoneyTransfer({ ...base, purpose: 'loan', borrowed: loan._id, date: day, from: where.account, amountOut: main, value, interest, expense: expense?._id || null, dueBefore: loan.dueOn, note });
  await Promise.all([move.validate(), expense?.validate()]);
  // A full monthly payment moves the date on; a smaller one leaves the rest due.
  const moves = loan.plan === 'monthly' && loan.dueOn && total >= loan.instalment;
  const done = await CompanyLoan.updateOne({ _id: loan._id, turn: loan.turn }, { $inc: { turn: 1 }, $set: { dueOn: moves ? following(loan.dueOn, loan.dueDay) : loan.dueOn } });
  if (!done.modifiedCount) throw fail(409, 'This has just changed. Refresh and look again.');
  await expense?.save();
  await move.save();
  return null;
}));

// Only the last payment can be taken back, so that the dates stay right.
router.delete('/:id/payments/:payment', route(async (req) => {
  const loan = await find(req, 'active');
  const last = await MoneyTransfer.findOne({ borrowed: loan._id, from: { $ne: null } }).sort('-date -createdAt');
  if (!last || String(last._id) !== req.params.payment) throw fail(409, 'Only the last payment can be deleted.');
  await assertOpen(req.companyOwnerId, last.date);
  const done = await CompanyLoan.updateOne({ _id: loan._id, turn: loan.turn }, { $inc: { turn: 1 }, $set: { dueOn: last.dueBefore } });
  if (!done.modifiedCount) throw fail(409, 'This has just changed. Refresh and look again.');
  if (last.expense) await Expense.deleteOne({ _id: last.expense });
  await last.deleteOne();
  return null;
}));

router.delete('/:id', route(async (req) => {
  const loan = await find(req, 'waiting', 'rejected', 'approved', 'active');
  if (loan.status === 'active') {
    if (!hasFullAccess(req.user)) throw fail(403, 'This needs the Operations Manager or the Super Admin.');
    if (await MoneyTransfer.exists({ borrowed: loan._id, from: { $ne: null } })) throw fail(409, 'Payments were made on this loan, so it has to stay.');
    await assertOpen(req.companyOwnerId, loan.startedOn);
    await MoneyTransfer.deleteMany({ borrowed: loan._id });
  }
  await loan.deleteOne();
  return null;
}));

module.exports = router;
