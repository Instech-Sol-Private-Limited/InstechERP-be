// What the Accounts department offers to automations. Loans and settlements never mention an amount.
const Expense = require('../../models/Expense');
const Invoice = require('../../models/Invoice');
const TaxDate = require('../../models/TaxDate');
const { borrowedOf } = require('../../utils/accounts/borrowing');
const { describe, withPayments } = require('../../utils/accounts/invoices');

const text = (key, label) => ({ key, label, type: 'text' });
const number = (key, label) => ({ key, label, type: 'number' });
const date = (key, label) => ({ key, label, type: 'date' });
const currency = { key: 'currency', label: 'Currency', type: 'choice', options: ['PKR', 'USD'].map((value) => ({ value, label: value })) };
const sentence = (value) => value.charAt(0).toUpperCase() + value.slice(1);
const category = { key: 'category', label: 'Category', type: 'choice', options: Expense.schema.path('category').enumValues.filter((c) => c !== 'salary').map((value) => ({ value, label: sentence(value) })) };

// Only Accounts and the people with full access can open these pages.
const noPage = { hr: '', admin: '', project_manager: '', bd_manager: '' };
const PREPARER = [{ key: 'preparer', label: 'Whoever prepared it' }];
const INVOICE = { group: 'Invoices', about: 'none', recordLabel: 'Invoice number', link: '/accounts?tab=invoices', roleLinks: noPage, fields: [text('client', 'Client'), number('amount', 'Amount'), currency, date('dueDate', 'Due date')] };
const BILL = { group: 'Bills', about: 'none', recordLabel: 'Bill', link: '/accounts?tab=bills', roleLinks: noPage, fields: [text('supplier', 'Supplier'), category, number('amount', 'Amount'), currency, date('dueDate', 'Due date')], people: [{ key: 'recorder', label: 'Whoever entered it' }] };
const LOAN = { group: 'Advances and loans', recordLabel: null, link: '/accounts?tab=loans', roleLinks: noPage, people: PREPARER, fields: [{ key: 'kind', label: 'Kind', type: 'choice', options: [{ value: 'advance', label: 'Advance' }, { value: 'loan', label: 'Loan' }] }] };
const BORROWED = { group: 'Company loans', about: 'none', recordLabel: 'Lender', link: '/accounts?tab=loans&view=company', roleLinks: noPage, people: PREPARER, fields: [date('dueDate', 'Next payment')] };
const SETTLEMENT = { group: 'Final settlements', recordLabel: null, link: '/accounts?tab=settlements', roleLinks: { ...noPage, hr: '/hr?tab=offboarding' }, people: PREPARER, fields: [date('lastDay', 'Last working day')] };
const MONTH = { group: 'Month-end', about: 'none', recordLabel: 'Month', link: '/accounts?tab=close', roleLinks: noPage, people: PREPARER, fields: [text('month', 'Month (YYYY-MM)')] };

module.exports = {
  triggers: [
    { ...INVOICE, recordLabel: 'Client', key: 'accounts.invoice.drafted', label: 'The ERP prepares an invoice that repeats' },
    { ...INVOICE, key: 'accounts.invoice.sent', label: 'An invoice is sent' },
    { ...INVOICE, key: 'accounts.invoice.paid', label: 'An invoice is fully paid' },
    {
      ...INVOICE, key: 'accounts.invoice.due', kind: 'date', label: 'An unpaid invoice is due',
      find: async ({ owner, day }) => (await withPayments(owner, await Invoice.find({ owner, status: 'sent', dueDate: day }).lean())).filter((i) => i.left > 0).map(describe),
      still: async ({ owner, event }) => (await withPayments(owner, await Invoice.find({ owner, _id: event.record.id, status: 'sent' }).lean())).some((i) => i.left > 0),
    },
    { ...BILL, key: 'accounts.bill.added', label: 'A bill is entered' },
    { ...BILL, key: 'accounts.bill.repeated', label: 'The ERP enters a bill that repeats' },
    { ...BILL, key: 'accounts.bill.waiting', label: 'A bill needs approval' },
    { ...BILL, key: 'accounts.bill.approved', label: 'A bill is approved' },
    { ...BILL, key: 'accounts.bill.rejected', label: 'A bill is not approved' },
    { ...BILL, key: 'accounts.bill.paid', label: 'A bill is paid' },
    {
      ...BILL, key: 'accounts.bill.due', kind: 'date', label: 'An unpaid bill is due',
      find: async ({ owner, day }) => (await Expense.find({ owner, status: 'pending', dueDate: day, category: { $ne: 'salary' } }).lean()).map((b) => ({ record: { kind: 'bill', id: b._id, label: b.title }, data: { ...b, supplier: b.vendor }, people: { recorder: b.createdBy } })),
    },
    { ...LOAN, key: 'accounts.loan.waiting', label: 'An advance or loan needs approval' },
    { ...LOAN, key: 'accounts.loan.approved', label: 'An advance or loan is approved' },
    { ...LOAN, key: 'accounts.loan.rejected', label: 'An advance or loan is not approved' },
    { ...BORROWED, key: 'accounts.borrowed.waiting', label: 'A company loan needs approval' },
    { ...BORROWED, key: 'accounts.borrowed.approved', label: 'A company loan is approved' },
    { ...BORROWED, key: 'accounts.borrowed.rejected', label: 'A company loan is not approved' },
    {
      ...BORROWED, key: 'accounts.borrowed.due', kind: 'date', label: 'A payment on a company loan is due',
      find: async ({ owner, day }) => (await borrowedOf(owner)).filter((l) => l.dueOn === day).map((l) => ({ record: { kind: 'borrowed', id: l._id, label: l.lender }, data: { dueDate: l.dueOn }, people: { preparer: l.createdBy } })),
    },
    { ...SETTLEMENT, key: 'accounts.settlement.waiting', label: 'A final settlement needs approval' },
    { ...SETTLEMENT, key: 'accounts.settlement.approved', label: 'A final settlement is approved' },
    { ...SETTLEMENT, key: 'accounts.settlement.rejected', label: 'A final settlement is sent back' },
    { ...SETTLEMENT, key: 'accounts.settlement.paid', label: 'A final settlement is paid' },
    {
      key: 'accounts.tax.due', kind: 'date', group: 'Tax calendar', label: 'A tax date is due', about: 'none', recordLabel: 'What has to be done', link: '/accounts?tab=taxes', roleLinks: noPage, fields: [date('dueDate', 'Due date')],
      find: async ({ owner, day }) => (await TaxDate.find({ owner, finished: false, due: day }).lean()).map((d) => ({ record: { kind: 'tax', id: d._id, label: d.title }, data: { dueDate: d.due } })),
    },
    { ...MONTH, key: 'accounts.month.waiting', label: 'A month is ready to be closed' },
    { ...MONTH, key: 'accounts.month.closed', label: 'A month is closed' },
    { ...MONTH, key: 'accounts.month.opened', label: 'A month is sent back or opened again' },
  ],
  templates: [
    {
      key: 'accounts-invoice', group: 'Invoices', name: 'Invoice is late', description: 'Asks Accounts to follow up three days after the due date.',
      trigger: { key: 'accounts.invoice.due', config: { when: 'after', days: 3, time: '10:00' } },
      steps: [{ action: 'task', config: { to: ['role:accountant'], title: 'Follow up on {{record}} with {{client}}', details: 'It was due on {{dueDate}} and is not fully paid. Write down the reminder on the invoice.', dueInDays: 1 } }],
    },
    {
      key: 'accounts-bill', group: 'Bills', name: 'Bill due soon', description: 'Reminds Accounts two days before a bill is due.',
      trigger: { key: 'accounts.bill.due', config: { when: 'before', days: 2, time: '09:30' } },
      steps: [{ action: 'notify', config: { to: ['role:accountant'], title: '{{record}} is due on {{dueDate}}', message: 'Supplier: {{supplier}}.' } }],
    },
    {
      key: 'accounts-approve', group: 'Bills', name: 'Bill needs approval', description: 'Tells the Operations Manager as soon as a bill is waiting.',
      trigger: { key: 'accounts.bill.waiting' },
      steps: [{ action: 'notify', config: { to: ['role:operations_manager'], title: 'Bill to approve: {{record}}', message: 'Supplier: {{supplier}}. Due on {{dueDate}}.' } }],
    },
    {
      key: 'accounts-borrowed', group: 'Company loans', name: 'Loan payment coming up', description: 'Gives Accounts a task three days before a payment on a company loan is due.',
      trigger: { key: 'accounts.borrowed.due', config: { when: 'before', days: 3, time: '09:00' } },
      steps: [{ action: 'task', config: { to: ['role:accountant'], title: 'Loan payment to {{record}}', details: 'Due on {{dueDate}}. Enter it under Advances and loans, Company loans.', dueInDays: 3 } }],
    },
    {
      key: 'accounts-tax', group: 'Tax calendar', name: 'Tax date coming up', description: 'Gives Accounts a task three days before every date on the tax calendar.',
      trigger: { key: 'accounts.tax.due', config: { when: 'before', days: 3, time: '09:00' } },
      steps: [{ action: 'task', config: { to: ['role:accountant'], title: '{{record}}', details: 'Due on {{dueDate}}. Mark it as done on the tax calendar.', dueInDays: 3 } }],
    },
    {
      key: 'accounts-leaver', group: 'Final settlements', name: 'Prepare the final settlement', description: 'Gives Accounts a task when someone starts to leave.',
      trigger: { key: 'hr.offboarding.started' },
      steps: [{ action: 'task', config: { to: ['role:accountant'], title: 'Final settlement for {{employee.name}}', details: 'Last working day: {{date}}. Prepare it under Accounts, Final settlements.', dueInDays: 7 } }],
    },
    {
      key: 'accounts-close', group: 'Month-end', name: 'Close last month', description: 'Reminds Accounts on the 3rd to close the month before.',
      trigger: { key: 'schedule', config: { every: 'month', monthDay: 3, time: '09:00' } },
      steps: [{ action: 'task', config: { to: ['role:accountant'], title: 'Close last month', details: 'Go through the list under Accounts, Month-end.', dueInDays: 5 } }],
    },
  ],
};
