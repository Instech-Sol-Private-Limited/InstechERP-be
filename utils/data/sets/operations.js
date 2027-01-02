// Operations: equipment, subscriptions and what is being bought.
const Equipment = require('../../../models/Equipment');
const Subscription = require('../../../models/Subscription');
const { runsOperations } = require('../../operations/access');
const { col, fail } = require('./kit');

const operations = { group: 'Operations', see: runsOperations, bring: runsOperations };

module.exports = [
  {
    ...operations, key: 'equipment', label: 'Equipment', model: Equipment, same: ['name', 'tag'], repeat: true,
    about: 'Everything comes in as spare. Give it to people on the Equipment page.',
    columns: [col('name', 'What it is'), col('kind', 'Kind'), col('tag', 'Serial number'), col('place', 'Where it is'), col('boughtOn', 'Bought on', 'day'), col('warrantyUntil', 'Warranty until', 'day'), col('serviceOn', 'Next service', 'day'), col('serviceMonths', 'Service every (months)'), col('note', 'Note'), col('goneOn', 'Gone since', 'read day'), col('goneWhy', 'What happened', 'read')],
    async check(doc) {
      if (doc.tag && doc.isModified('tag') && (await Equipment.exists({ owner: doc.owner, tag: doc.tag, goneOn: null, _id: { $ne: doc._id } }))) throw fail(400, 'This serial number is on the list already');
    },
  },
  {
    ...operations, key: 'subscriptions', label: 'Subscriptions', model: Subscription, same: ['name', 'provider'],
    columns: [col('name', 'Name'), col('kind', 'Kind'), col('provider', 'Provider'), col('purpose', 'What it is for'), col('amount', 'Price'), col('currency', 'Currency'), col('everyMonths', 'Paid every (months)'), col('renewsOn', 'Renews on', 'day'), col('renewsItself', 'Renews by itself'), col('noticeDays', 'Cancel (days before)'), col('responsible', 'Looked after by'), col('seats', 'People paid for'), col('people', 'Used by'), col('loginAt', 'Where the login is'), col('link', 'Link'), col('note', 'Note'), col('endedOn', 'Ended on', 'day')],
  },
];
