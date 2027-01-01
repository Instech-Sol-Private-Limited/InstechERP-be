// Business Development.
const BdMoney = require('../../../models/BdMoney');
const IncentivePayout = require('../../../models/IncentivePayout');
const Lead = require('../../../models/Lead');
const Proposal = require('../../../models/Proposal');
const { bdPeople, mine, runsAccounts, runsBd, settingsFor, worksInBd } = require('../../bd/access');
const { readLink } = require('../../links');
const { col, fail, full, notLater, own, parts, same } = require('./kit');

const GROUP = 'BD';
// Somebody's own work, or everybody's for whoever runs the department.
async function checkPerson(req, person, before) {
  if (!runsBd(req.user)) {
    if (person && !same(person, req.user)) throw fail(400, 'You can only bring in your own work');
    return;
  }
  if (person && !same(person, before) && !same(person, req.user) && !(await bdPeople(req.companyOwnerId)).some((p) => same(p, person))) throw fail(400, 'This login is not from the BD team');
}
// Profiles and niches that are new in a file are added to the lists people choose from.
const learn = (fields) => async (rows, req) => {
  const settings = await settingsFor(req.companyOwnerId);
  for (const [field, list] of fields) settings[list] = [...new Set([...settings[list], ...rows.map(({ doc }) => doc[field]).filter(Boolean)])];
  await settings.save();
};

module.exports = [
  {
    key: 'proposals', label: 'Daily log of proposals', group: GROUP, model: Proposal, days: 'sentOn', see: worksInBd, bring: worksInBd, scope: async (req) => mine(req, 'by'), same: ['sentOn', 'title', 'link'],
    columns: [
      col('sentOn', 'Sent on'), col('by', 'Sent by', 'new'), col('byName', 'Sent by (without a login)', 'new'), col('profile', 'Profile'), col('title', 'Job title'), col('link', 'Link'), col('country', 'Country'), col('clientHistory', 'Client history'), col('strategy', 'Strategy'), col('place', 'Proposals before ours'), col('extras', 'Extras'),
      col('connects', 'Connects'), col('boost', 'Boost'), col('refunded', 'Refunded'), col('interviewing', 'Interviewing'), col('invites', 'Invites'), col('activity', 'Activity'), col('viewedOn', 'Viewed on'), col('closedOn', 'Closed on'), col('closedWhy', 'Closed because'), col('lead', 'Became the lead', 'read'),
    ],
    start: (req) => (runsBd(req.user) ? {} : { by: req.user._id }),
    async check(doc, { before, isNew, req }) {
      if (isNew && !doc.by && !doc.byName) doc.by = req.user._id;
      await checkPerson(req, doc.by, before?.by);
      if (!runsBd(req.user) && doc.byName) throw fail(400, 'You can only bring in your own work');
      doc.link = readLink(doc.link);
      notLater(doc.sentOn, 'The day it was sent');
      if (doc.closedWhy && !doc.closedOn) doc.closedOn = doc.sentOn;
    },
    after: learn([['profile', 'profiles']]),
  },
  {
    key: 'leads', label: 'Leads', group: GROUP, model: Lead, days: 'repliedOn', see: worksInBd, bring: worksInBd, scope: async (req) => mine(req, 'bd'), same: ['clientName', 'repliedOn', 'title'],
    columns: [
      col('clientName', 'Client'), col('bd', 'BD', 'new'), col('bdName', 'BD (without a login)', 'new'), col('title', 'Job title'), col('country', 'Country'), col('profile', 'Profile'), col('source', 'Came through'), col('niche', 'Niche'), col('link', 'Link'), col('clientBudget', 'Client budget'), col('offer', 'Our offer'), col('scopeLink', 'Scope link'),
      col('proposalSentOn', 'Proposal sent on'), col('repliedOn', 'Answered on'), col('meetingOn', 'Meeting on'), col('met', 'Met'), col('lastContactOn', 'Last contact'), col('followUpOn', 'Follow up on'), col('status', 'Status', 'new'), col('lostWhy', 'Lost because', 'new'), col('closedOn', 'Closed on', 'new'), col('value', 'Value'), col('currency', 'Currency'),
      parts('notes', 'Notes', ['day', 'byName', 'text']), col('project', 'Project', 'read'),
    ],
    start: (req) => (runsBd(req.user) ? {} : { bd: req.user._id }),
    async check(doc, { before, isNew, req }) {
      if (isNew && !doc.bd && !doc.bdName) doc.bd = req.user._id;
      await checkPerson(req, doc.bd, before?.bd);
      if (!runsBd(req.user) && doc.bdName) throw fail(400, 'You can only bring in your own work');
      doc.link = readLink(doc.link);
      doc.scopeLink = readLink(doc.scopeLink);
      if (isNew && ['won', 'dead'].includes(doc.status) && !doc.closedOn) throw fail(400, 'Write the day it was closed');
    },
    after: learn([['profile', 'profiles'], ['niche', 'niches']]),
  },
  {
    key: 'bd-money', label: 'Connects bought and withdrawals', group: GROUP, model: BdMoney, days: 'day', see: (user) => runsBd(user) || runsAccounts(user), bring: runsBd, same: ['kind', 'day', 'profile', 'amount'], repeat: true,
    about: 'Connects come in as a record of the past. A new purchase goes to Accounts from the Connects page.',
    columns: [col('kind', 'Kind', 'new'), col('day', 'Day'), col('profile', 'Profile'), col('amount', 'Amount (USD)'), col('fee', 'Fee (USD)'), col('connects', 'Connects'), col('expectedOn', 'Expected on'), col('arrivedOn', 'Arrived on'), col('invoiceNumber', 'Invoice number'), col('note', 'Note'), col('status', 'With Accounts', 'read'), col('by', 'Recorded by', 'read')],
    start: (req) => ({ by: req.user._id }),
    async check(doc, { isNew }) {
      if (!isNew && doc.status && doc.isModified()) throw fail(400, 'This purchase is with Accounts. Change it on the Connects page');
      notLater(doc.day, 'The day');
    },
  },
  {
    key: 'incentives-paid', label: 'Incentives paid', group: GROUP, model: IncentivePayout, days: 'day', see: (user) => full(user) || runsAccounts(user) || user?.role === 'bd_manager', bring: runsAccounts, same: ['user', 'day', 'amount'], repeat: true,
    columns: [col('user', 'Paid to'), col('day', 'Day'), col('amount', 'Amount (USD)'), col('note', 'Note'), col('by', 'Recorded by', 'read')],
    start: (req) => ({ by: req.user._id }),
    scope: async (req) => own(req),
    async check(doc, { req }) {
      if (doc.isModified() && req.user.role !== 'superadmin' && same(doc.user, req.user)) throw fail(400, 'Someone else has to record your own money');
      notLater(doc.day, 'The day');
    },
  },
];
