// Statements of the bank, and bills that look like they were entered twice.
const Expense = require('../../models/Expense');
const { lastDayOf } = require('../../utils/accounts/pay');
const { monthName } = require('../../utils/accounts/periods');
const { checkedAt } = require('../../utils/accounts/statements');

const text = (key, label) => ({ key, label, type: 'text' });
const noPage = { hr: '', admin: '', project_manager: '', bd_manager: '' };
// The accounts that use statements and are not finished with the month that ends on `day`.
const unfinished = async (owner, day) => (await checkedAt(owner, day)).filter((a) => !a.covered || a.open);

module.exports = {
  triggers: [
    {
      key: 'accounts.statement.open', kind: 'date', afterOnly: true, group: 'Month-end', label: 'A month is over and its statement is not checked', about: 'none', recordLabel: 'Accounts', link: '/accounts?tab=bank', roleLinks: noPage, fields: [text('month', 'Month')],
      find: async ({ owner, day }) => {
        const accounts = day === lastDayOf(day.slice(0, 7)) ? await unfinished(owner, day) : [];
        return accounts.length ? [{ record: { kind: 'statement', id: 'month', label: accounts.map((a) => a.name).join(', ') }, data: { month: monthName(day.slice(0, 7)) } }] : [];
      },
    },
    {
      key: 'accounts.bill.double', group: 'Bills', label: 'A bill or expense looks like one that is already there', about: 'none', recordLabel: 'Bill or expense', link: '/accounts?tab=bills&view=looks', roleLinks: noPage,
      fields: [text('supplier', 'Supplier'), { key: 'category', label: 'Category', type: 'choice', options: Expense.schema.path('category').enumValues.filter((c) => c !== 'salary').map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) })) }], people: [{ key: 'recorder', label: 'Whoever entered it' }],
    },
  ],
  templates: [
    {
      key: 'accounts-statement', group: 'Month-end', name: 'Check the statement of last month', description: 'Reminds Accounts on the 2nd, if they upload statements and last month is not finished.',
      trigger: { key: 'accounts.statement.open', config: { when: 'after', days: 2, time: '09:30' } },
      steps: [{ action: 'notify', config: { to: ['role:accountant'], title: 'Check the {{month}} statement', message: 'Upload it for {{record}}, and say what the open rows are.' } }],
    },
    {
      key: 'see-double-bill', group: 'Bills', name: 'Bill may be entered twice', description: 'Tells Accounts when a new bill or expense looks like one that is already there.',
      trigger: { key: 'accounts.bill.double' },
      steps: [{ action: 'notify', config: { to: ['role:accountant'], title: 'Entered twice? {{record}}', message: 'It looks like one that is already in the ERP. Have a look before it is paid.' } }],
    },
  ],
};
