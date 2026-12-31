// Bills, loans, final settlements and month-ends that need the last word. Listed with the other approvals.
const CompanyLoan = require('../../models/CompanyLoan');
const Expense = require('../../models/Expense');
const MonthClose = require('../../models/MonthClose');
const Settlement = require('../../models/Settlement');
const StaffLoan = require('../../models/StaffLoan');
const { hasFullAccess } = require('../roles');
const { same } = require('../hr/access');
const { monthName } = require('./periods');

async function accountsWaitingFor(user, owner) {
  if (!hasFullAccess(user)) return [];
  const mayDecide = (doc) => user.role === 'superadmin' || !same(user.employee, doc.employee);
  const [bills, loans, settlements, months, borrowed] = await Promise.all([
    Expense.find({ owner, 'approval.status': 'waiting' }).select('title vendor createdBy updatedAt').populate('createdBy', 'name').lean(),
    StaffLoan.find({ owner, status: 'waiting' }).select('kind employee employeeName createdBy updatedAt').populate('createdBy', 'name').lean(),
    Settlement.find({ owner, status: 'waiting' }).select('employee employeeName preparedBy updatedAt').populate('preparedBy', 'name').lean(),
    MonthClose.find({ owner, status: 'waiting' }).select('month sentBy updatedAt').populate('sentBy', 'name').lean(),
    CompanyLoan.find({ owner, status: 'waiting' }).select('lender createdBy updatedAt').populate('createdBy', 'name').lean(),
  ]);
  const item = (kind, doc, title, by, href) => ({ _id: doc._id, kind, title, by: by?.name || '', at: doc.updatedAt, href });
  return [
    ...bills.map((b) => item('bill', b, `Bill: ${b.title}${b.vendor ? `, ${b.vendor}` : ''}`, b.createdBy, '/accounts?tab=bills')),
    ...loans.filter(mayDecide).map((l) => item('loan', l, `${l.kind === 'loan' ? 'Loan' : 'Advance'} for ${l.employeeName}`, l.createdBy, '/accounts?tab=loans')),
    ...settlements.filter(mayDecide).map((s) => item('settlement', s, `Final settlement of ${s.employeeName}`, s.preparedBy, `/accounts?tab=settlements&open=${s._id}`)),
    ...borrowed.map((l) => item('borrowed', l, `Company loan from ${l.lender}`, l.createdBy, '/accounts?tab=loans&view=company')),
    ...months.map((m) => item('month', m, `Close ${monthName(m.month)}`, m.sentBy, `/accounts?tab=close&month=${m.month}`)),
  ].sort((a, b) => a.at - b.at);
}

module.exports = { accountsWaitingFor };
