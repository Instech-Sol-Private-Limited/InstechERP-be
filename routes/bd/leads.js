// Clients who answered, until their project is handed over or the lead is dead.
const express = require('express');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const ProjectNote = require('../../models/ProjectNote');
const Proposal = require('../../models/Proposal');
const Prospect = require('../../models/Prospect');
const { protect } = require('../../middleware/auth');
const { bdManagers, bdOnly, bdPeople, companyMembers, fail, managersOnly, mine, noPasswords, pick, readDay, readPerson, route, runsBd, settingsFor } = require('../../utils/bd/access');
const { readDraft } = require('../../utils/bd/handovers');
const { leadEvent, linkProject } = require('../../utils/bd/leads');
const { inTeam, teamsOf } = require('../../utils/bd/teams');
const { addDays, todayKey } = require('../../utils/calendar');
const { readLink } = require('../../utils/links');
const { tellUsers } = require('../../utils/notify');

const router = express.Router();
router.use(protect, bdOnly);

const FIELDS = ['clientName', 'country', 'profile', 'source', 'niche', 'title', 'link', 'clientBudget', 'offer', 'scopeLink', 'value', 'currency', 'met', 'gig'];

async function read(req, lead) {
  const data = pick(req.body, FIELDS);
  for (const key of ['link', 'scopeLink']) if (data[key] !== undefined) data[key] = readLink(data[key]);
  if (data.value === '') data.value = null;
  for (const key of ['proposalSentOn', 'repliedOn']) if (req.body[key] !== undefined) data[key] = readDay(req.body[key], { past: true });
  for (const key of ['meetingOn', 'followUpOn']) if (req.body[key] !== undefined) data[key] = readDay(req.body[key]);
  lead.set(data);
  return lead;
}
// Whose work it is. Each team has its own, and whoever runs the department has all of them.
function readTeam(req, wanted) {
  if (!inTeam(req.user, wanted)) throw fail(400, 'Choose one of your own teams.');
  return wanted;
}
const find = async (req) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...mine(req, 'bd') });
  if (!lead) throw fail(404, 'Client not found, or they are not yours.');
  return lead;
};
const mustBeOpen = (lead) => {
  if (!Lead.OPEN.includes(lead.status)) throw fail(409, lead.status === 'won' ? 'This client is already won.' : 'This lead is dead. Open it again first.');
};

router.get('/', route(async (req) => {
  const manages = runsBd(req.user);
  const settings = await settingsFor(req.companyOwnerId);
  const [leads, people, projects] = await Promise.all([
    Lead.find(mine(req, 'bd')).select('-draft').populate('bd notes.by', 'name').populate('project', 'name').populate('prospect', 'company position email phone linkedin website touches').sort('-repliedOn -createdAt').lean(),
    manages ? bdPeople(req.companyOwnerId) : [],
    Project.find({ user: { $in: await companyMembers(req.companyOwnerId) }, ...(!manages && { bd: { $in: [null, req.user._id] } }) }).select('name clientName').sort('name').lean(),
  ]);
  const taken = new Set((await Lead.find({ owner: req.companyOwnerId, project: { $ne: null } }).distinct('project')).map(String));
  return { today: todayKey(), manages, teams: teamsOf(req.user), fiverrProfiles: settings.fiverrProfiles, gigs: settings.gigs, people, projects: projects.filter((p) => !taken.has(String(p._id))), profiles: settings.profiles, niches: settings.niches, followUpDays: settings.followUpDays, leads };
}));

// For clients who came without a proposal: an invite, a direct message, somebody who comes back.
router.post('/', route(async (req) => {
  const today = todayKey();
  const settings = await settingsFor(req.companyOwnerId);
  const lead = await read(req, new Lead({ owner: req.companyOwnerId, team: readTeam(req, req.body.team || teamsOf(req.user)[0]), bd: await readPerson(req, req.body.bd), repliedOn: today, followUpOn: addDays(today, settings.followUpDays) }));
  if (lead.source === 'proposal') lead.source = 'direct';
  lead.lastContactOn = lead.repliedOn;
  // Somebody who orders a gig is won at once. The handover is next.
  const ordered = lead.source === 'order';
  if (ordered) {
    if (!(lead.value > 0)) throw fail(400, 'Enter what the order is worth.');
    lead.set({ status: 'won', closedOn: lead.repliedOn, followUpOn: null });
  }
  if (String(req.body.note || '').trim()) {
    noPasswords(req.body.note);
    lead.notes.push({ day: today, by: req.user._id, text: req.body.note });
  }
  await lead.save();
  leadEvent(ordered ? 'won' : 'answered', lead, req.user);
  return { _id: lead._id };
}, 201));

router.patch('/:id', route(async (req) => {
  const lead = await read(req, await find(req));
  if (req.body.team && req.body.team !== lead.team) lead.team = readTeam(req, req.body.team);
  if (req.body.bd && runsBd(req.user)) lead.bd = await readPerson(req, req.body.bd);
  await lead.save();
  return null;
}));

// What was said, and when to be in touch again. An open lead always has a next step.
router.post('/:id/notes', route(async (req) => {
  const lead = await find(req);
  mustBeOpen(lead);
  noPasswords(req.body.text);
  const today = todayKey();
  const status = req.body.status || (lead.status === 'new' ? 'engaging' : lead.status);
  if (!Lead.OPEN.includes(status)) throw fail(400, 'Choose where it stands.');
  const followUpOn = readDay(req.body.followUpOn);
  if (!followUpOn || followUpOn < today) throw fail(400, 'Choose when to follow up next.');
  const meetingOn = status === 'meeting' ? readDay(req.body.meetingOn) || lead.meetingOn : lead.meetingOn;
  if (status === 'meeting' && !meetingOn) throw fail(400, 'Choose the day of the meeting.');
  lead.notes.push({ day: today, by: req.user._id, text: req.body.text });
  lead.set({ status, followUpOn, meetingOn, lastContactOn: today, ...(req.body.met !== undefined && { met: req.body.met === true }) });
  await lead.save();
  return null;
}, 201));

// The client said yes. The handover to the project manager follows, now or once the details are there.
router.post('/:id/won', route(async (req) => {
  const lead = await find(req);
  mustBeOpen(lead);
  const value = Number(req.body.value);
  if (!(value > 0)) throw fail(400, 'Enter what the project is worth.');
  const today = todayKey();
  lead.set({ status: 'won', value, currency: req.body.currency || lead.currency, closedOn: today, lastContactOn: today, followUpOn: null });
  if (String(req.body.note || '').trim()) {
    noPasswords(req.body.note);
    lead.notes.push({ day: today, by: req.user._id, text: req.body.note });
  }
  await lead.save();
  leadEvent('won', lead, req.user);
  if (!runsBd(req.user)) await tellUsers(req.companyOwnerId, await bdManagers(req.companyOwnerId), { title: `${lead.clientName} said yes`, message: `Won by ${req.user.name}. The handover to the project manager is next.`, link: `/bd?tab=leads&open=${lead._id}` });
  return null;
}));

// The handover form as far as it is filled in.
router.put('/:id/draft', route(async (req) => {
  const lead = await find(req);
  if (lead.project) throw fail(409, 'This client has already been handed over.');
  if (lead.status !== 'won') throw fail(409, 'Mark the client as won first.');
  const draft = readDraft(req.body);
  noPasswords(...Object.values(draft).filter((v) => typeof v === 'string'));
  await Lead.updateOne({ _id: lead._id, project: null }, { draft, draftOn: todayKey() });
  return null;
}));

router.post('/:id/dead', route(async (req) => {
  const lead = await find(req);
  mustBeOpen(lead);
  if (!req.body.lostWhy) throw fail(400, 'Choose why it did not work out.');
  lead.set({ status: 'dead', lostWhy: req.body.lostWhy, closedOn: todayKey(), followUpOn: null });
  if (String(req.body.note || '').trim()) {
    noPasswords(req.body.note);
    lead.notes.push({ day: todayKey(), by: req.user._id, text: req.body.note });
  }
  await lead.save();
  leadEvent('dead', lead, req.user);
  return null;
}));

router.post('/:id/reopen', route(async (req) => {
  const lead = await find(req);
  if (Lead.OPEN.includes(lead.status)) throw fail(409, 'This lead is open.');
  if (lead.project) throw fail(409, 'This client has already been handed over.');
  const { followUpDays } = await settingsFor(req.companyOwnerId);
  lead.set({ status: 'engaging', lostWhy: '', closedOn: null, followUpOn: addDays(todayKey(), followUpDays) });
  await lead.save();
  return null;
}));

// Won, and the project is already in the ERP. Otherwise the handover makes it (routes/delivery/projects.js).
router.post('/:id/link', route(async (req) => {
  const lead = await find(req);
  if (lead.project) throw fail(409, 'This client has already been handed over.');
  if (lead.status === 'dead') throw fail(409, 'This lead is dead. Open it again first.');
  const project = await linkProject(lead, req.body.project, req.user);
  return { _id: project._id };
}, 201));

router.delete('/:id', managersOnly, route(async (req) => {
  const lead = await find(req);
  if (lead.project) throw fail(409, 'There is a project for this client, so the record has to stay.');
  await Proposal.updateMany({ lead: lead._id }, { lead: null });
  await Prospect.updateMany({ lead: lead._id }, { lead: null, status: 'open', closedOn: null, nextOn: todayKey() });
  await ProjectNote.deleteMany({ lead: lead._id });
  await lead.deleteOne();
  return null;
}));

module.exports = router;
