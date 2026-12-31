// What the BD team is measured on, and the month in one table. Everything is worked out from the records themselves.
const BdMoney = require('../../models/BdMoney');
const IncentivePayout = require('../../models/IncentivePayout');
const Lead = require('../../models/Lead');
const Payment = require('../../models/Payment');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const Proposal = require('../../models/Proposal');
const User = require('../../models/User');
const { addDays, addMonths } = require('../calendar');
const { getCurrencySetting, toUSD } = require('../currency');
const { companyMembers } = require('./access');

const FIGURES = [
  { key: 'viewRate', label: 'Proposals viewed', unit: '%', better: 'higher', about: 'Of the proposals sent in this month, how many the client opened' },
  { key: 'replyRate', label: 'Proposals answered', unit: '%', better: 'higher', about: 'How many led to a conversation. Agencies commonly report 18 to 45%' },
  { key: 'winRate', label: 'Proposals won', unit: '%', better: 'higher', about: 'How many became a project. Agencies commonly report 6 to 20%' },
  { key: 'closeRate', label: 'Clients won', unit: '%', better: 'higher', about: 'Of the clients closed in this month, won against dead' },
  { key: 'connectsPerReply', label: 'Connects for each answer', unit: 'connects', better: 'lower', about: 'Connects used, without the refunded ones' },
  { key: 'prototypeReplyRate', label: 'Answers with a prototype', unit: '%', better: 'higher', about: 'The same share, only for proposals that came with a prototype' },
];

const cents = (n) => Math.round(n * 100) / 100;
const share = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const total = (list, value) => list.reduce((s, x) => s + (value(x) || 0), 0);
const range = (from, to) => ({ $gte: from, $lte: to });
const dates = (from, to) => ({ $gte: new Date(`${from}T00:00:00.000Z`), $lt: new Date(`${addDays(to, 1)}T00:00:00.000Z`) });
const monthDays = (month) => [`${month}-01`, addDays(addMonths(`${month}-01`, 1), -1)];

// Proposals of a period with what came of them.
function measure(proposals, closed) {
  const answered = proposals.filter((p) => p.lead);
  const prototypes = proposals.filter((p) => p.extras?.includes('prototype'));
  const used = total(proposals, (p) => p.connects - p.refunded);
  const won = closed.filter((l) => l.status === 'won');
  return {
    sent: proposals.length,
    viewed: proposals.filter((p) => p.viewedOn || p.lead).length,
    answered: answered.length,
    meetings: answered.filter((p) => p.lead.met).length,
    landed: answered.filter((p) => p.lead.status === 'won').length,
    connects: used,
    won: won.length,
    dead: closed.length - won.length,
    viewRate: share(proposals.filter((p) => p.viewedOn || p.lead).length, proposals.length),
    replyRate: share(answered.length, proposals.length),
    winRate: share(answered.filter((p) => p.lead.status === 'won').length, proposals.length),
    closeRate: share(won.length, closed.length),
    connectsPerReply: answered.length ? Math.round(used / answered.length) : null,
    prototypeReplyRate: share(prototypes.filter((p) => p.lead).length, prototypes.length),
  };
}

const proposalsIn = (filter, from, to) => Proposal.find({ ...filter, sentOn: range(from, to) }).select('by byName profile connects refunded viewedOn extras lead').populate('lead', 'status met').lean();
const closedIn = (filter, from, to) => Lead.find({ ...filter, status: { $in: ['won', 'dead'] }, closedOn: range(from, to) }).select('bd bdName status value currency').lean();

async function moneyOf(owner, from, to) {
  const projects = await Project.find({ user: { $in: await companyMembers(owner) } }).select('_id').lean();
  const [payments, records, setting, finished] = await Promise.all([
    Payment.find({ project: { $in: projects.map((p) => p._id) }, status: 'received', date: dates(from, to) }).select('amount netAmount feeAmount currency').lean(),
    BdMoney.find({ owner, day: range(from, to) }).lean(),
    getCurrencySetting(owner),
    ProjectPlan.countDocuments({ owner, deliveredOn: range(from, to) }),
  ]);
  const usd = (key) => cents(total(payments, (p) => toUSD(p[key], p.currency, setting.usdToPkrRate)));
  const withdrawn = records.filter((r) => r.kind === 'withdrawal');
  return {
    rate: setting.usdToPkrRate,
    finished,
    received: usd('amount'), fees: usd('feeAmount'), afterFees: usd('netAmount'),
    connectsCost: cents(total(records.filter((r) => r.kind === 'connects'), (r) => r.amount)),
    withdrawn: cents(total(withdrawn, (r) => r.amount)), withdrawalFees: cents(total(withdrawn, (r) => r.fee)),
    arrived: cents(total(withdrawn, (r) => r.amount - r.fee)),
  };
}

const worth = (closed, rate) => cents(total(closed.filter((l) => l.status === 'won'), (l) => toUSD(l.value || 0, l.currency, rate)));

// The whole month for whoever runs the department: the company, each person and each profile.
async function monthFigures(owner, month, people) {
  const [from, to] = monthDays(month);
  const [proposals, closed, money] = await Promise.all([proposalsIn({ owner }, from, to), closedIn({ owner }, from, to), moneyOf(owner, from, to)]);
  const keyFor = (id, name) => (id ? String(id) : `name:${name || ''}`);
  const names = new Map(people.map((p) => [String(p._id), p.name]));
  const known = await User.find({ _id: { $in: [...proposals.map((p) => p.by), ...closed.map((l) => l.bd)].filter(Boolean) } }).select('name').lean();
  known.forEach((u) => names.set(String(u._id), u.name));
  [...proposals.map((p) => [p.by, p.byName]), ...closed.map((l) => [l.bd, l.bdName])].forEach(([id, name]) => { if (!id) names.set(keyFor(id, name), name || 'Nobody'); });
  const all = measure(proposals, closed);
  return {
    month,
    all: { ...all, ...money, value: worth(closed, money.rate) },
    people: [...names].map(([key, name]) => {
      const won = closed.filter((l) => keyFor(l.bd, l.bdName) === key);
      return { key, name, ...measure(proposals.filter((p) => keyFor(p.by, p.byName) === key), won), value: worth(won, money.rate) };
    }).sort((a, b) => b.sent - a.sent || b.won - a.won),
    profiles: [...new Set(proposals.map((p) => p.profile))].sort().map((profile) => ({ profile, ...measure(proposals.filter((p) => p.profile === profile), []) })),
  };
}

// For the monthly review of each person: { [employee id]: { proposalsSent, ... } }.
async function measureBd(owner, employees, from, to) {
  const users = await User.find({ employee: { $in: employees }, role: { $in: ['bd', 'bd_manager'] } }).select('employee').lean();
  if (!users.length) return {};
  const ids = users.map((u) => u._id);
  const [proposals, closed] = await Promise.all([proposalsIn({ owner, by: { $in: ids } }, from, to), closedIn({ owner, bd: { $in: ids } }, from, to)]);
  return Object.fromEntries(users.map((u) => {
    const own = (id) => String(id) === String(u._id);
    const m = measure(proposals.filter((p) => own(p.by)), closed.filter((l) => own(l.bd)));
    return [String(u.employee), { proposalsSent: m.sent, proposalsViewed: m.viewRate, proposalsAnswered: m.replyRate, clientsWon: m.won }];
  }));
}

// What everybody earned from the money their clients paid, against what was paid out to them. In USD.
async function incentives(owner, settings, only = null) {
  const setting = await getCurrencySetting(owner);
  const projects = await Project.find({ user: { $in: await companyMembers(owner) }, bd: only || { $ne: null } }).select('name clientName bd').populate('bd', 'name').sort('-createdAt').lean();
  const [payments, payouts] = await Promise.all([
    Payment.find({ project: { $in: projects.map((p) => p._id) }, status: 'received' }).select('project amount currency').lean(),
    IncentivePayout.find({ owner, ...(only && { user: only }) }).populate('user by', 'name').sort('-day -createdAt').lean(),
  ]);
  const percentOf = (id) => settings.rates.find((r) => String(r.user) === String(id))?.percent ?? settings.incentivePercent;
  const rows = projects.filter((p) => p.bd).map((p) => {
    const received = cents(total(payments.filter((x) => String(x.project) === String(p._id)), (x) => toUSD(x.amount, x.currency, setting.usdToPkrRate)));
    const percent = percentOf(p.bd._id);
    return { _id: p._id, name: p.name, clientName: p.clientName, bd: p.bd, received, percent, earned: cents((received * percent) / 100) };
  });
  const users = new Map([...rows.map((r) => r.bd), ...payouts.map((p) => p.user).filter(Boolean)].map((u) => [String(u._id), u]));
  return {
    projects: rows,
    payouts,
    people: [...users.values()].map((u) => {
      const own = rows.filter((r) => String(r.bd._id) === String(u._id));
      const earned = cents(total(own, (r) => r.earned));
      const paid = cents(total(payouts.filter((p) => String(p.user?._id) === String(u._id)), (p) => p.amount));
      return { _id: u._id, name: u.name, percent: percentOf(u._id), projects: own.length, received: cents(total(own, (r) => r.received)), earned, paid, left: cents(earned - paid) };
    }).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

module.exports = { FIGURES, cents, incentives, measureBd, monthFigures };
