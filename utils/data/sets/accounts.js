// Accounts and payroll. A closed month stays closed: nothing dated in it comes in or changes.
const CompanyAsset = require('../../../models/CompanyAsset');
const CompanyLoan = require('../../../models/CompanyLoan');
const Employee = require('../../../models/Employee');
const Expense = require('../../../models/Expense');
const ExpenseRequest = require('../../../models/ExpenseRequest');
const Invoice = require('../../../models/Invoice');
const MoneyAccount = require('../../../models/MoneyAccount');
const MoneyTransfer = require('../../../models/MoneyTransfer');
const MonthClose = require('../../../models/MonthClose');
const PayAdjustment = require('../../../models/PayAdjustment');
const Payment = require('../../../models/Payment');
const Payroll = require('../../../models/Payroll');
const PayrollRequest = require('../../../models/PayrollRequest');
const PayrollRun = require('../../../models/PayrollRun');
const Project = require('../../../models/Project');
const Repeat = require('../../../models/Repeat');
const Settlement = require('../../../models/Settlement');
const StaffLoan = require('../../../models/StaffLoan');
const TaxDate = require('../../../models/TaxDate');
const TaxDeposit = require('../../../models/TaxDeposit');
const Vendor = require('../../../models/Vendor');
const { runsAccounts } = require('../../accounts/access');
const { placeWaiting } = require('../../accounts/adjustments');
const { membersOf, readAccount } = require('../../accounts/ledger');
const { assertOpen } = require('../../accounts/periods');
const { settingsFor } = require('../../accounts/settings');
const { isSignedOff, syncOpenPayrollRuns } = require('../../accounts/sheets');
const { getCurrencySetting, toPKR } = require('../../currency');
const { recalcProjectFinancials } = require('../../projectOps');
const { visibleExpenses } = require('../../salaryAccess');
const { canSeeSalaries, col, fail, full, is, keyOf, may, notLater, own, parts, same } = require('./kit');

const GROUP = 'Accounts';
const PAY = 'Payroll';
const accounts = { group: GROUP, see: runsAccounts };
const pays = (user) => canSeeSalaries(user) && may(user, 'payrolls');
const unique = (rows, pathOf) => [...new Set(rows.map(pathOf).filter(Boolean).map(String))];

// Only Accounts says through which account money went. Another currency needs the amount as the account shows it.
async function checkAccount(req, doc, currency) {
  if (!doc.isModified('account') && !doc.isModified('accountAmount')) return;
  if (!runsAccounts(req.user)) throw fail(400, 'Only Accounts can say through which account it went');
  doc.set(await readAccount(req.companyOwnerId, { account: doc.account, accountAmount: doc.accountAmount }, currency));
}
const paidThrough = [col('account', 'Account'), col('accountAmount', 'Amount on the account')];
const SIGNED_OFF = ['employee', 'employeeName', 'currency', 'month', 'baseSalary', 'allowance', 'bonus', 'overtime', 'deductions', 'advance', 'loanDeduction', 'tax', 'eobi', 'eobiEmployer'];

module.exports = [
  {
    key: 'payments', label: 'Client payments', group: GROUP, model: Payment, days: 'date',
    see: (user) => is('admin', 'accountant')(user) && may(user, 'payments'), bring: (user) => is('admin', 'accountant')(user) && may(user, 'payments'),
    scope: async (req) => ({ user: { $in: await membersOf(req.companyOwnerId) } }), same: ['project', 'date', 'amount'], repeat: true,
    columns: [col('project', 'Project', 'new'), col('date', 'Date'), col('amount', 'Amount'), col('currency', 'Currency'), col('feeAmount', 'Fee'), col('taxAmount', 'Tax'), col('netAmount', 'After fees', 'read'), col('hours', 'Hours'), col('status', 'Status'), col('paymentMethod', 'Paid by'), col('note', 'Note'), ...paidThrough, col('invoice', 'Invoice', 'read')],
    async check(doc, { before, given, isNew, req }) {
      if (isNew) {
        const project = await Project.findById(doc.project).lean();
        if (!project) throw fail(400, 'Write the project');
        if (!given.has('currency')) doc.currency = project.currency || 'USD';
        if (!given.has('feeAmount')) doc.feeAmount = Math.round((doc.amount || 0) * (project.serviceFeePercent || 0)) / 100;
        if (!given.has('taxAmount')) doc.taxAmount = Math.round((doc.amount || 0) * (project.taxPercent || 0)) / 100;
        doc.set({ user: project.user, rateSnapshot: project.hourlyRate || null, exchangeRateSnapshot: (await getCurrencySetting(req.companyOwnerId)).usdToPkrRate || 280 });
      }
      if (!doc.isModified()) return;
      if (doc.feeAmount + doc.taxAmount > doc.amount) throw fail(400, 'The fee and tax are more than the amount');
      doc.netAmount = Math.max(doc.amount - doc.feeAmount - doc.taxAmount, 0);
      if (!isNew && doc.accountAmount !== null && ['amount', 'feeAmount', 'taxAmount', 'currency'].some((k) => doc.isModified(k)) && !doc.isModified('accountAmount')) doc.set({ account: null, accountAmount: null });
      if (doc.status === 'pending' && doc.account) throw fail(400, 'Money that has not arrived has no account yet');
      await checkAccount(req, doc, doc.currency);
      await assertOpen(req.companyOwnerId, before?.date, doc.date);
    },
    async after(rows, req) { for (const id of unique(rows, ({ doc }) => doc.project)) await recalcProjectFinancials(id, req.companyOwnerId); },
  },
  {
    ...accounts, key: 'invoices', label: 'Invoices', model: Invoice, days: 'issueDate', bring: runsAccounts, same: ['project', 'issueDate', 'number', 'clientName'], repeat: true,
    about: 'New invoices come in as drafts. Old ones that were already sent keep their number.',
    columns: [
      col('number', 'Number', 'new'), col('status', 'Status', 'new'), col('project', 'Project'), col('clientName', 'Client'), col('clientEmail', 'Client email'), col('clientAddress', 'Client address'), col('currency', 'Currency'), col('issueDate', 'Date'), col('dueDate', 'Due'), parts('lines', 'Lines', ['text', 'quantity', 'price']), col('discount', 'Discount'), col('taxPercent', 'Tax %'), col('total', 'Total', 'read'), col('note', 'Note'), col('voidReason', 'Void because', 'new'),
    ],
    start: (req) => ({ createdBy: req.user._id }),
    async check(doc, { isNew, req }) {
      if (!isNew && doc.isModified() && doc.status !== 'draft') throw fail(400, 'This invoice was sent. Void it and make a new one');
      if (doc.dueDate < doc.issueDate) throw fail(400, 'It is due before the date of the invoice');
      if (!isNew) return;
      if (doc.status === 'draft' && doc.number) throw fail(400, 'A draft has no number yet. Write Sent when it was already sent');
      if (doc.status !== 'draft') {
        if (!doc.number) throw fail(400, 'An invoice that was sent needs its number');
        if (await Invoice.exists({ ...own(req), number: doc.number })) throw fail(400, `Number ${doc.number} is already used`);
        // INV-2026-0007 counts along, so the next number follows after it.
        const serial = doc.number.match(/(\d{4})-(\d{1,5})$/);
        doc.set({ serial: serial ? Number(serial[1]) * 100000 + Number(serial[2]) : null, sentAt: new Date(`${doc.issueDate}T00:00:00.000Z`) });
        await assertOpen(req.companyOwnerId, doc.issueDate);
      }
    },
    unique: ['number'],
  },
  {
    ...accounts, key: 'suppliers', label: 'Suppliers', model: Vendor, bring: runsAccounts, same: ['name'],
    columns: [col('name', 'Name'), col('email', 'Email'), col('phone', 'Phone'), col('taxNumber', 'Tax number'), col('filer', 'On the tax list'), col('taxKind', 'Tax held back'), col('payTo', 'Pay to'), col('payDays', 'Pay within (days)'), col('note', 'Note'), col('archived', 'Hidden')],
    async check(doc, { req }) {
      if (doc.isModified('taxKind') && doc.taxKind !== 'none' && !(await settingsFor(req.companyOwnerId)).withholding.some((w) => w.key === doc.taxKind)) throw fail(400, '"Tax held back" is not in Accounts settings');
    },
  },
  {
    ...accounts, key: 'repeats', label: 'Bills and invoices that repeat', model: Repeat, why: 'It starts from a bill or an invoice that is in the ERP.',
    columns: [col('name', 'What'), col('kind', 'Kind'), col('everyMonths', 'Every (months)'), col('nextOn', 'Next one on'), col('paused', 'Paused'), col('stopped', 'Paused because')],
  },
  {
    key: 'expenses', label: 'Expenses and bills', group: GROUP, model: Expense, days: 'date',
    see: (user) => may(user, 'expenses'), bring: (user) => may(user, 'expenses'),
    scope: async (req) => ({ ...own(req), ...visibleExpenses(req.user) }), same: ['title', 'date', 'amount', 'billNumber'], repeat: true,
    columns: [
      col('title', 'What'), col('category', 'Category'), col('amount', 'Amount'), col('currency', 'Currency'), col('date', 'Date'), col('status', 'Status'), col('vendor', 'Bought from'), col('supplier', 'Supplier'), col('billNumber', 'Bill number'), col('dueDate', 'Due'), col('paidOn', 'Paid on', 'day'), col('paidBy', 'Paid by'), col('paymentMethod', 'Payment method'), col('taxWithheld', 'Tax held back', 'read'),
      ...paidThrough, col('link', 'Link'), col('note', 'Note'), col('origin', 'Written by the ERP for', 'read'), col('approval.status', 'Approval', 'read'),
    ],
    start: (req) => ({ createdBy: req.user._id }),
    async check(doc, { before, isNew, req }) {
      if (!doc.isModified()) return;
      const approval = before?.approval?.status || 'none';
      if (before?.origin) throw fail(400, 'The ERP wrote this expense itself. Change it where it comes from');
      if (approval !== 'none' && ['amount', 'currency', 'vendor', 'supplier', 'status'].some((k) => doc.isModified(k))) throw fail(400, 'This bill went through approval. Change it under Bills');
      if (doc.category === 'salary' && !canSeeSalaries(req.user)) throw fail(400, 'Salaries are for HR and Accounts');
      if (doc.isModified('supplier') && doc.supplier) doc.vendor = (await Vendor.findById(doc.supplier).select('name').lean()).name;
      if (doc.status === 'pending') {
        if (doc.account || doc.paidOn) throw fail(400, 'A bill that is not paid has no account and no payment date');
        if (doc.supplier && !doc.dueDate) throw fail(400, 'Write when the bill is due');
      }
      if (isNew && doc.billNumber && doc.supplier && (await Expense.exists({ ...own(req), supplier: doc.supplier, billNumber: doc.billNumber }))) throw fail(400, `Bill ${doc.billNumber} from this supplier is already entered`);
      if (isNew && doc.status === 'pending' && doc.dueDate) {
        const [{ billLimit }, { usdToPkrRate }] = await Promise.all([settingsFor(req.companyOwnerId), getCurrencySetting(req.companyOwnerId)]);
        // Whoever said yes to the import saw the bill, so it does not wait for a second yes.
        if (toPKR(doc.amount, doc.currency, usdToPkrRate) > billLimit) doc.approval = full(req.user) || req.approvedBy ? { status: 'approved', by: req.approvedBy || req.user._id, at: new Date() } : { status: 'waiting' };
      }
      if (!isNew && doc.accountAmount !== null && (doc.isModified('amount') || doc.isModified('currency')) && !doc.isModified('accountAmount')) doc.set({ account: null, accountAmount: null });
      await checkAccount(req, doc, doc.currency);
      await assertOpen(req.companyOwnerId, before?.date, before?.paidOn, doc.date, doc.paidOn);
    },
  },
  {
    ...accounts, key: 'expense-requests', label: 'Expense requests', model: ExpenseRequest, days: 'date', why: 'A request is made and approved in the ERP.',
    columns: [col('requesterName', 'Asked by'), col('title', 'For'), col('category', 'Category'), col('amount', 'Amount'), col('currency', 'Currency'), col('date', 'Date'), col('vendor', 'Bought from'), col('status', 'Status'), col('stage', 'Waiting for'), col('receiptLink', 'Receipt'), col('note', 'Note')],
  },
  {
    ...accounts, key: 'accounts', label: 'Bank accounts and cash boxes', model: MoneyAccount, bring: runsAccounts, same: ['name'],
    columns: [col('name', 'Name'), col('kind', 'Kind'), col('currency', 'Currency', 'new'), col('openingBalance', 'Opening balance', 'new'), col('openingDate', 'Used from', 'new'), col('archived', 'Hidden'), parts('checks', 'Checked with the statement', ['month', 'balance', 'note'], 'read')],
    async check(doc, { isNew, req }) { if (isNew) await assertOpen(req.companyOwnerId, doc.openingDate); },
  },
  {
    ...accounts, key: 'transfers', label: 'Transfers between accounts', model: MoneyTransfer, days: 'date', bring: runsAccounts, same: ['date', 'from', 'to', 'amountOut', 'amountIn'], repeat: true,
    changes: 'A transfer that is in the ERP is deleted and entered again',
    columns: [col('date', 'Date'), col('from', 'From'), col('amountOut', 'Amount out'), col('to', 'To'), col('amountIn', 'Amount in'), col('note', 'Note'), col('purpose', 'Belongs to', 'read'), col('borrowed', 'Company loan', 'read'), col('value', 'Repaid', 'read'), col('interest', 'Interest', 'read')],
    start: (req) => ({ createdBy: req.user._id }),
    async check(doc, { req }) {
      const [from, to] = await Promise.all([doc.from, doc.to].map((id) => id && MoneyAccount.findById(id).lean()));
      if (!from && !to) throw fail(400, 'Write an account');
      if (same(from, to)) throw fail(400, 'Choose two different accounts');
      if (from && to && from.currency === to.currency) doc.amountIn = doc.amountOut || doc.amountIn;
      if ((from && !(doc.amountOut > 0)) || (to && !(doc.amountIn > 0))) throw fail(400, 'Write the amount');
      if (!from) doc.amountOut = 0;
      if (!to) doc.amountIn = 0;
      if (!(from && to) && !doc.note) throw fail(400, 'Say what the correction is for');
      notLater(doc.date);
      for (const account of [from, to].filter(Boolean)) if (doc.date < account.openingDate) throw fail(400, `${account.name} is only used from ${account.openingDate}`);
      await assertOpen(req.companyOwnerId, doc.date);
    },
  },
  {
    ...accounts, key: 'property', label: 'Company property', model: CompanyAsset, days: 'boughtOn', bring: runsAccounts, same: ['name', 'boughtOn', 'amount'], repeat: true,
    columns: [col('name', 'What'), col('kind', 'Kind'), col('amount', 'Cost (PKR)'), col('boughtOn', 'Bought on'), col('months', 'Loses its value over (months)'), col('goneOn', 'Gone on'), col('note', 'Note')],
    start: (req) => ({ createdBy: req.user._id }),
    async check(doc) {
      notLater(doc.boughtOn);
      notLater(doc.goneOn);
      if (doc.kind === 'deposit') doc.months = 0;
      if (doc.goneOn && doc.goneOn < doc.boughtOn) throw fail(400, 'It cannot be gone before it was bought');
    },
  },
  {
    ...accounts, key: 'company-loans', label: 'Company loans', model: CompanyLoan, why: 'A loan is approved and paid out in the ERP.',
    columns: [col('lender', 'Lender'), col('kind', 'Kind'), col('currency', 'Currency'), col('amount', 'Amount'), col('startedOn', 'Since'), col('rate', 'Interest % a year'), col('plan', 'Repaid'), col('instalment', 'Each month'), col('dueOn', 'Next payment'), col('status', 'Status'), col('link', 'Agreement'), col('note', 'Note')],
  },
  {
    ...accounts, key: 'tax-deposits', label: 'Tax deposits', model: TaxDeposit, days: 'paidOn', why: 'A deposit is checked against what was held back, so it is entered under Taxes.',
    columns: [col('kind', 'Kind'), col('month', 'For the month'), col('amount', 'Amount (PKR)'), col('paidOn', 'Paid on'), col('reference', 'Reference'), col('account', 'Account')],
  },
  {
    ...accounts, key: 'tax-dates', label: 'Tax dates', model: TaxDate, bring: runsAccounts, same: ['title'],
    columns: [col('title', 'What has to be done'), col('every', 'Every'), col('due', 'Next date'), col('note', 'Note'), col('finished', 'Finished', 'read'), parts('done', 'Done', ['due', 'on', 'reference'], 'read')],
    async check(doc) { if (doc.isModified('due') && doc.due) doc.day = Number(doc.due.slice(8)); },
  },
  {
    ...accounts, key: 'month-closes', label: 'Closed months', model: MonthClose, days: 'month', why: 'A month is checked and closed in the ERP.',
    columns: [col('month', 'Month'), col('status', 'Status'), col('result.income', 'Income (PKR)'), col('result.expenses', 'Expenses (PKR)'), col('result.payroll', 'Salaries (PKR)'), col('result.profit', 'Profit (PKR)'), col('closedBy', 'Closed by'), col('closedAt', 'Closed', 'time'), col('comment', 'Comment')],
  },
  {
    key: 'salaries', label: 'Salaries', group: PAY, model: Payroll, days: 'month', see: pays, bring: pays, same: ['employeeName', 'month'],
    columns: [
      col('employee', 'Employee'), col('employeeName', 'Name on the payslip'), col('role', 'Job'), col('department', 'Department'), col('month', 'Month'), col('workingDays', 'Working days'), col('presentDays', 'Present'), col('paidLeaves', 'Paid leave'), col('unpaidLeaves', 'Unpaid leave'), col('absentDays', 'Absent'), col('lateDays', 'Late'),
      ...[['baseSalary', 'Basic salary'], ['allowance', 'Allowance'], ['bonus', 'Bonus'], ['overtime', 'Overtime'], ['deductions', 'Deductions'], ['advance', 'Advance'], ['loanDeduction', 'Loan'], ['tax', 'Tax'], ['eobi', 'EOBI'], ['eobiEmployer', 'EOBI paid by the company']].map(([p, l]) => col(p, l)),
      col('arrears', 'Correction added', 'read'), col('recovery', 'Correction taken back', 'read'), col('grossSalary', 'Gross', 'read'), col('netSalary', 'Net', 'read'), col('currency', 'Currency'), col('status', 'Status'), col('paidDate', 'Paid on'), col('paymentMethod', 'Payment method'), ...paidThrough, col('note', 'Note'),
    ],
    start: (req) => ({ createdBy: req.user._id }),
    early: (doc, { nameOf }) => { if (doc.employee && !doc.employeeName) doc.employeeName = nameOf('Employee', doc.employee).replace(/ \[[0-9a-f]{24}\]$/, ''); },
    async check(doc, { before, isNew, req }) {
      if (!doc.isModified()) return;
      const person = doc.employee && (await Employee.findById(doc.employee).select('designation department').lean());
      if (isNew && person) doc.set({ role: doc.role || person.designation, department: doc.department || person.department });
      if (doc.employee && (isNew || doc.isModified('employee') || doc.isModified('month')) && (await Payroll.exists({ ...own(req), employee: doc.employee, month: doc.month, _id: { $ne: doc._id } }))) throw fail(400, 'They already have a salary for that month');
      if (isNew && (await PayrollRun.exists({ ...own(req), month: doc.month, status: { $in: ['approved', 'paid'] } }))) throw fail(400, 'The salary sheet of that month is already approved');
      if (!isNew && SIGNED_OFF.some((k) => doc.isModified(k)) && (await isSignedOff(doc._id, req.companyOwnerId))) throw fail(400, 'This salary is on an approved salary sheet');
      if (!isNew && ['employee', 'currency', 'month'].some((k) => doc.isModified(k)) && (await PayAdjustment.exists({ payroll: doc._id }))) throw fail(400, 'A correction of an earlier month is on this salary');
      if (doc.status !== 'paid' && doc.account) throw fail(400, 'A salary that is not paid has no account yet');
      await checkAccount(req, doc, doc.currency);
      await assertOpen(req.companyOwnerId, before?.month, before?.paidDate, doc.month, doc.status === 'paid' && (keyOf(doc.paidDate) || undefined));
    },
    async after(rows, req) {
      for (const month of unique(rows.flatMap(({ doc, before }) => [doc.month, before?.month]), (m) => m)) await syncOpenPayrollRuns(req.companyOwnerId, month, req.user._id);
      for (const { doc, isNew } of rows) if (isNew && doc.employee) await placeWaiting(req.companyOwnerId, doc.employee, req.user);
    },
  },
  {
    key: 'salary-sheets', label: 'Salary sheets', group: PAY, model: PayrollRun, days: 'month', see: pays, why: 'A salary sheet is made from the salaries and approved in the ERP.',
    columns: [col('month', 'Month'), col('title', 'Title'), col('status', 'Status'), col('employeeCount', 'People'), col('grossTotal', 'Gross (PKR)'), col('deductionsTotal', 'Deductions (PKR)'), col('netTotal', 'Net (PKR)'), col('createdBy', 'Made by'), col('reviewedBy', 'Answered by'), col('approvedAt', 'Approved', 'time'), col('paidAt', 'Paid', 'time'), col('notes', 'Notes')],
  },
  {
    key: 'salary-questions', label: 'Salary questions', group: PAY, model: PayrollRequest, days: 'month', see: is('accountant'), why: 'A question is asked and answered in the ERP.',
    columns: [col('employee', 'Employee'), col('month', 'Month'), col('topic', 'About'), col('details', 'Details'), col('status', 'Status'), col('outcome.side', 'Outcome'), col('outcome.amount', 'Amount'), col('outcome.currency', 'Currency')],
  },
  {
    key: 'salary-corrections', label: 'Salary corrections', group: PAY, model: PayAdjustment, days: 'month', see: is('accountant'), why: 'A correction follows from an approved request.',
    columns: [col('employee', 'Employee'), col('month', 'For the month'), col('side', 'Add or take back'), col('amount', 'Amount'), col('currency', 'Currency'), col('from', 'Comes from')],
  },
  {
    key: 'settlements', label: 'Final settlements', group: PAY, model: Settlement, days: 'lastDay', see: is('accountant'), why: 'A settlement follows from an offboarding and is approved in the ERP.',
    columns: [col('employeeName', 'Employee'), col('designation', 'Designation'), col('lastDay', 'Last day'), col('basicSalary', 'Basic salary'), parts('lines', 'Lines', ['side', 'label', 'detail', 'amount']), col('net', 'To pay'), col('status', 'Status'), col('paidOn', 'Paid on'), col('note', 'Note')],
  },
  {
    key: 'staff-loans', label: 'Advances and loans to employees', group: PAY, model: StaffLoan, see: is('accountant'), why: 'An advance is approved and paid out in the ERP, and taken back from the salary.',
    columns: [col('employeeName', 'Employee'), col('kind', 'Kind'), col('amount', 'Amount (PKR)'), col('instalment', 'Taken back each month'), col('startMonth', 'From the month'), col('status', 'Status'), col('givenOn', 'Given on'), col('settled', 'In the final settlement'), parts('returns', 'Paid back by hand', ['day', 'amount', 'note']), col('reason', 'Reason')],
  },
];
