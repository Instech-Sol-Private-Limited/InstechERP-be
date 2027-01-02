// What came of the proposals of the last six months, by how they were written. Counted from the log, without the AI.
const Lead = require('../../models/Lead');
const Proposal = require('../../models/Proposal');
const { addDays, todayKey } = require('../calendar');

const ENOUGH = 20; // proposals in a line before it says anything
const DAYS = 180;
const WAIT = 7; // days a client gets to answer before a proposal counts
const PLACES = ['1-5', '5-10', '10-15', '15-20', '20-50', '50+'];
const EXTRAS = { portfolio: 'A portfolio', prototype: 'A prototype', video: 'A video', audit: 'An audit' };
const LOST = { hired_other: 'Hired somebody else', budget: 'Budget', no_answer: 'Stopped answering', not_real: 'Not a real job', not_a_fit: 'Not a fit', job_cancelled: 'Job cancelled', other: 'Something else' };

const share = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

async function resultsOf(owner) {
  const today = todayKey();
  const [from, to] = [addDays(today, -DAYS), addDays(today, -WAIT)];
  const [proposals, lost] = await Promise.all([
    Proposal.find({ owner, sentOn: { $gte: from, $lte: to } }).select('profile strategy place extras boost country lead').populate('lead', 'status').lean(),
    Lead.find({ owner, status: 'dead', closedOn: { $gte: from } }).select('lostWhy').lean(),
  ]);
  const row = (label, rows) => {
    const answered = rows.filter((p) => p.lead).length;
    return { label, sent: rows.length, replyRate: share(answered, rows.length), winRate: share(rows.filter((p) => p.lead?.status === 'won').length, rows.length), ...(rows.length < ENOUGH && { few: true }) };
  };
  const by = (list) => list.map(([label, test]) => row(label, proposals.filter(test))).filter((r) => r.sent);
  const each = (key) => by([...new Set(proposals.map((p) => p[key]).filter(Boolean))].map((v) => [v, (p) => p[key] === v])).sort((a, b) => b.sent - a.sent);
  const reasons = lost.reduce((all, l) => ({ ...all, [l.lostWhy || 'unknown']: (all[l.lostWhy || 'unknown'] || 0) + 1 }), {});
  return {
    from, to, enough: ENOUGH,
    all: row('All proposals', proposals),
    groups: [
      { title: 'How it was written', rows: by([['Quality proposal', (p) => p.strategy === 'quality'], ['Quick proposal', (p) => p.strategy === 'quick']]) },
      { title: 'What was added', rows: by([...Object.entries(EXTRAS).map(([key, label]) => [label, (p) => p.extras?.includes(key)]), ['Nothing added', (p) => !p.extras?.length]]) },
      { title: 'Proposals already sent by others', rows: by(PLACES.map((v) => [v, (p) => p.place === v])) },
      { title: 'Boosted or not', rows: by([['Boosted', (p) => p.boost > 0], ['Not boosted', (p) => !p.boost]]) },
      { title: 'Profile', rows: each('profile') },
      { title: 'Country of the client', rows: each('country').slice(0, 6) },
    ].filter((g) => g.rows.length > 1),
    lost: Object.entries(reasons).map(([key, count]) => ({ label: LOST[key] || 'No reason written down', count })).sort((a, b) => b.count - a.count),
  };
}

module.exports = { resultsOf };
