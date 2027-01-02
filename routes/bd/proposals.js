// The daily log: every proposal that was sent, and what came of it.
const express = require('express');
const Lead = require('../../models/Lead');
const Proposal = require('../../models/Proposal');
const { protect } = require('../../middleware/auth');
const { bdOnly, fail, mine, peopleIn, pick, readDay, readPerson, route, runsBd, same, settingsFor } = require('../../utils/bd/access');
const { leadEvent } = require('../../utils/bd/leads');
const { OF_UPWORK, TEAMS, inTeam, teamOf } = require('../../utils/bd/teams');
const { addDays, addMonths, isMonthKey, todayKey } = require('../../utils/calendar');
const { readLink } = require('../../utils/links');

const router = express.Router();
router.use(protect, bdOnly);

const FIELDS = ['profile', 'title', 'link', 'country', 'clientHistory', 'strategy', 'place', 'extras', 'connects', 'boost', 'refunded', 'interviewing', 'invites', 'activity', 'closedWhy', 'gig', 'offer'];

// Upwork adds "?success" to the same address.
const sameJob = (link) => link.split('?')[0].replace(/\/$/, '');

async function read(req, proposal) {
  const data = pick(req.body, FIELDS);
  if (data.link !== undefined) data.link = readLink(data.link);
  for (const key of ['connects', 'boost', 'refunded']) if (data[key] === '') data[key] = 0;
  for (const key of ['interviewing', 'invites']) if (data[key] === '') data[key] = null;
  if (req.body.sentOn !== undefined) data.sentOn = readDay(req.body.sentOn, { past: true });
  if (req.body.viewed !== undefined) data.viewedOn = req.body.viewed ? proposal.viewedOn || todayKey() : null;
  if (data.closedWhy !== undefined) data.closedOn = data.closedWhy ? proposal.closedOn || todayKey() : null;
  proposal.set(data);
  if (proposal.link && proposal.isModified('link')) {
    const start = sameJob(proposal.link).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const twin = await Proposal.findOne({ owner: req.companyOwnerId, _id: { $ne: proposal._id }, link: new RegExp(`^${start}/?(\\?|$)`) }).select('title').lean();
    if (twin) throw fail(409, `This link is already in the log: ${twin.title}`);
  }
  return proposal;
}

const find = async (req) => {
  const proposal = await Proposal.findOne({ _id: req.params.id, ...mine(req, 'by') });
  if (!proposal) throw fail(404, 'Proposal not found, or it is not yours.');
  return proposal;
};

router.get('/', route(async (req) => {
  const month = req.query.month || todayKey().slice(0, 7);
  if (!isMonthKey(month)) throw fail(400, 'Choose a month.');
  const [from, to] = [`${month}-01`, addDays(addMonths(`${month}-01`, 1), -1)];
  const settings = await settingsFor(req.companyOwnerId);
  const manages = runsBd(req.user);
  const [rows, people] = await Promise.all([
    Proposal.find({ ...mine(req, 'by'), team: OF_UPWORK, sentOn: { $gte: from, $lte: to } }).populate('by', 'name').populate('lead', 'clientName status met value currency').sort('-sentOn -createdAt').lean(),
    manages ? peopleIn(req.companyOwnerId, 'upwork') : [],
  ]);
  return { today: todayKey(), month, manages, people, profiles: settings.profiles, niches: settings.niches, proposals: rows.map((p) => ({ ...p, mine: same(p.by, req.user) })) };
}));

router.post('/', route(async (req) => {
  const team = req.body.team === 'fiverr' ? 'fiverr' : 'upwork';
  if (!inTeam(req.user, team)) throw fail(403, `You are not in the ${TEAMS[team]} team. The BD Manager can add you.`);
  const proposal = await read(req, new Proposal({ owner: req.companyOwnerId, team, by: await readPerson(req, req.body.by), sentOn: todayKey() }));
  await proposal.save();
  return { _id: proposal._id };
}, 201));

router.patch('/:id', route(async (req) => {
  const proposal = await find(req);
  await read(req, proposal);
  if (req.body.by !== undefined && req.body.by !== '' && runsBd(req.user)) proposal.by = await readPerson(req, req.body.by);
  await proposal.save();
  return null;
}));

router.delete('/:id', route(async (req) => {
  const proposal = await find(req);
  if (proposal.lead) throw fail(409, 'A client came from this proposal, so it has to stay in the log.');
  await proposal.deleteOne();
  return null;
}));

// The client answered. The lead starts with everything the log already knows.
router.post('/:id/answered', route(async (req) => {
  const proposal = await find(req);
  if (proposal.lead) throw fail(409, 'This client is already among the leads.');
  const settings = await settingsFor(req.companyOwnerId);
  const repliedOn = readDay(req.body.repliedOn, { past: true }) || todayKey();
  if (repliedOn < proposal.sentOn) throw fail(400, 'The answer cannot be older than the proposal.');
  const lead = new Lead({
    ...pick(req.body, ['clientName', 'niche', 'clientBudget', 'offer']),
    team: teamOf(proposal), gig: proposal.gig,
    owner: req.companyOwnerId, bd: proposal.by, bdName: proposal.byName, proposal: proposal._id, source: 'proposal',
    country: proposal.country, profile: proposal.profile, title: proposal.title, link: proposal.link,
    proposalSentOn: proposal.sentOn, repliedOn, lastContactOn: repliedOn, followUpOn: addDays(todayKey(), settings.followUpDays), status: 'engaging',
    notes: String(req.body.note || '').trim() ? [{ day: repliedOn, by: req.user._id, text: req.body.note }] : [],
  });
  await lead.validate();
  const claimed = await Proposal.updateOne({ _id: proposal._id, lead: null }, { $set: { lead: lead._id, viewedOn: proposal.viewedOn || repliedOn, closedOn: null, closedWhy: '' } });
  if (!claimed.modifiedCount) throw fail(409, 'This client is already among the leads.');
  await lead.save();
  leadEvent('answered', lead, req.user);
  return { _id: lead._id };
}, 201));

module.exports = router;
