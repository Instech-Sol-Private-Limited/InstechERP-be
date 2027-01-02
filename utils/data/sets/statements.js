// Bank statements go out as lists. They come in on the page of the account, where they are compared.
const BankLine = require('../../../models/BankLine');
const BankStatement = require('../../../models/BankStatement');
const { runsAccounts } = require('../../accounts/access');
const { col } = require('./kit');

const statements = { group: 'Accounts', see: runsAccounts, why: 'Upload it under Bank and cash, where it is compared with the ERP.' };

module.exports = [
  {
    ...statements, key: 'statements', label: 'Bank statements', model: BankStatement, days: 'until',
    columns: [col('account', 'Account'), col('name', 'File'), col('from', 'From'), col('until', 'Until'), col('balance', 'Balance at the end'), col('added', 'New rows')],
  },
  {
    ...statements, key: 'statement-rows', label: 'Rows of bank statements', model: BankLine, days: 'day',
    columns: [col('account', 'Account'), col('day', 'Date'), col('text', 'Text'), col('amount', 'Amount'), col('balance', 'Balance'), col('records', 'Matched records', '', { get: (l) => l.records?.length || 0 }), col('aside', 'Set aside because')],
  },
];
