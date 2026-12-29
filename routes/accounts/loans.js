// Salary advances and staff loans. Accounts prepares them, the Operations Manager approves, and payroll takes them back.
const express = require('express');
const Employee = require('../../models/Employee');
const Expense = require('../../models/Expense');
const StaffLoan = require('../../models/StaffLoan');
const { protect } = require('../../middleware/auth');
const { accountsOnly, checkDecider, fail, finalSay, pick, route, same } = require('../../utils/accounts/access');
const { readAccount, readDay } = require('../../utils/accounts/ledger');
const { loansOf } = require('../../utils/accounts/loans');
const { assertOpen } = require('../../utils/accounts/periods');
const { emitEvent } = require('../../utils/events');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect, accountsOnly);

const loanEvent = (what, loan, user) => emitEvent(`accounts.loan.${what}`, { owner: loan.owner, actor: user._id, employee: loan.employee, record: { kind: 'loan', id: loan._id, label: loan.employeeName }, data: { kind: loan.kind }, people: { preparer: loan.createdBy } });

router.get('/', route(async (req) => {
  const [loans, repaid, employees] = await Promise.all([
    StaffLoan.find({ owner: req.companyOwnerId }).populate('createdBy decidedBy', 'name').sort('-createdAt').lean(),
    loansOf(req.companyOwnerId),
    Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName designation basicSalary').sort('employeeName').lean(),
  ]);
  const state = new Map(repaid.map((l) => [String(l._id), l]));
  return { loans: loans.map((l) => ({ ...l, repaid: state.get(String(l._id))?.repaid || 0, left: l.status === 'given' ? state.get(String(l._id)).left : l.status === 'rejected' ? 0 : l.amount })), employees };
}));

const FIELDS = ['kind', 'amount', 'instalment', 'startMonth', 'reason'];
const check = (loan) => { if (loan.instalment > loan.amount) loan.instalment = loan.amount; };

router.post('/', route(async (req) => {
  const employee = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId, status: 'active' }).lean();
  if (!employee) throw fail(404, 'Choose an active employee.');
  const loan = new StaffLoan({ ...pick(req.body, FIELDS), owner: req.companyOwnerId, employee: employee._id, employeeName: employee.employeeName, createdBy: req.user._id });
  check(loan);
  // Whoever gives the last word does not have to ask themselves, unless it is their own money.
  const own = same(req.user.employee, employee) && req.user.role !== 'superadmin';
  if (hasFullAccess(req.user) && !own) loan.set({ status: 'approved', decidedBy: req.user._id, decidedAt: new Date() });
  await loan.save();
  loanEvent(loan.status === 'approved' ? 'approved' : 'waiting', loan, req.user);
  return null;
}, 201));

const find = async (req, ...statuses) => {
  const loan = await StaffLoan.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!loan) throw fail(404, 'Not found.');
  if (!statuses.includes(loan.status)) throw fail(409, 'This has just changed. Refresh and look again.');
  return loan;
};

// Once it is given, only the monthly amount can still change.
router.patch('/:id', route(async (req) => {
  const loan = await find(req, 'waiting', 'rejected', 'given');
  loan.set(pick(req.body, loan.status === 'given' ? ['instalment'] : FIELDS));
  check(loan);
  if (loan.status === 'rejected') loan.status = 'waiting';
  const again = loan.isModified('status');
  await loan.save();
  if (again) loanEvent('waiting', loan, req.user);
  return null;
}));

router.delete('/:id', route(async (req) => {
  await (await find(req, 'waiting', 'rejected', 'approved')).deleteOne();
  return null;
}));

router.post('/:id/answer', finalSay, route(async (req) => {
  const { decision } = req.body;
  const comment = String(req.body.comment || '').trim();
  if (!['approved', 'rejected'].includes(decision)) throw fail(400, 'Choose an answer.');
  if (decision === 'rejected' && !comment) throw fail(400, 'Say why, so they know what to change.');
  const loan = await find(req, 'waiting');
  checkDecider(req.user, loan.employee);
  loan.set({ status: decision, comment, decidedBy: req.user._id, decidedAt: new Date() });
  await loan.save();
  loanEvent(decision, loan, req.user);
  return null;
}));

// The money is out: it counts as a salary expense now, and the later salaries are lower by the same amount.
router.post('/:id/give', route(async (req) => {
  const loan = await find(req, 'approved');
  const givenOn = readDay(req.body.givenOn);
  await assertOpen(req.companyOwnerId, givenOn);
  if (loan.startMonth < givenOn.slice(0, 7)) throw fail(400, 'It is taken back from a month before you gave it. Delete it and enter it again with a later month.');
  const where = await readAccount(req.companyOwnerId, req.body, 'PKR');
  const expense = new Expense({ owner: req.companyOwnerId, createdBy: req.user._id, title: `${loan.kind === 'loan' ? 'Loan' : 'Salary advance'}: ${loan.employeeName}`.slice(0, 120), category: 'salary', amount: loan.amount, currency: 'PKR', date: new Date(givenOn), paidOn: givenOn, status: 'paid', origin: 'staff_loan', ...where });
  const given = await StaffLoan.findOneAndUpdate({ _id: loan._id, status: 'approved' }, { $set: { status: 'given', givenOn, expense: expense._id } });
  if (!given) throw fail(409, 'This has just changed. Refresh and look again.');
  await expense.save();
  return null;
}));

module.exports = router;
