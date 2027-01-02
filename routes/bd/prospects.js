// The outreach team: people to write to on LinkedIn, to call and to email, until they are interested or not.
const express = require('express');
const Lead = require('../../models/Lead');
const Prospect = require('../../models/Prospect');
const { protect } = require('../../middleware/auth');
const { bdOnly, fail, managersOnly, mine, noPasswords, peopleIn, pick, readDay, readPerson, route, runsBd, settingsFor, teamOnly } = require('../../utils/bd/access');
const { leadEvent } = require('../../utils/bd/leads');
const { measureTouches, mustBeNew, touchesIn } = require('../../utils/bd/outreach');
const { addDays, todayKey } = require('../../utils/calendar');
const { readLink } = require('../../utils/links');

const router = express.Router();
router.use(protect, bdOnly, teamOnly('outreach'));

const FIELDS = ['name', 'company', 'position', 'email', 'phone', 'linkedin', 'website', 'country', 'niche', 'list', 'note'];
const PAGE = 100;
// What can happen on each channel. The last four close it, or make it a lead.
const HAPPENS = { linkedin: ['sent', 'accepted', 'later'], call: ['no_answer', 'later'], email: ['sent', 'later'] };
const ENDS = ['interested', 'not_interested', 'stop', 'wrong'];

function read(req, prospect) {
  const data = pick(req.body, FIELDS);
  for (const key of ['linkedin', 'website']) if (data[key] !== undefined) data[key] = readLink(data[key]);
  noPasswords(data.note);
  if (req.body.nextOn !== undefined && prospect.status === 'open') data.nextOn = readDay(req.body.nextOn);
  return prospect.set(data);
}
const find = async (req) => {
  const prospect = await Prospect.findOne({ _id: req.params.id, ...mine(req, 'by') });
  if (!prospect) throw fail(404, 'This person is not on your list.');
  return prospect;
};
const mustBeOpen = (prospect) => {
  if (prospect.status !== 'open') throw fail(409, prospect.status === 'lead' ? 'They are already among the leads.' : 'This one is closed. Open it again first.');
};

const VIEWS = (today) => ({
  due: { status: 'open', nextOn: { $ne: null, $lte: today } },
  new: { status: 'open', nextOn: null },
  waiting: { status: 'open', nextOn: { $gt: today } },
  lead: { status: 'lead' },
  closed: { status: 'closed' },
});
const ORDER = { due: 'nextOn _id', new: 'createdAt _id', waiting: 'nextOn _id', lead: '-closedOn _id', closed: '-closedOn _id' };

router.get('/', route(async (req) => {
  const today = todayKey();
  const owner = req.companyOwnerId;
  const manages = runsBd(req.user);
  const views = VIEWS(today);
  const show = views[req.query.show] ? req.query.show : 'due';
  const people = manages ? await peopleIn(owner, 'outreach') : [];
  const person = manages && /^[a-f\d]{24}$/i.test(req.query.person || '') ? req.query.person : null;
  const filter = { ...mine(req, 'by'), ...(person && { by: person }) };
  const q = String(req.query.q || '').trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (q) filter.$or = ['name', 'company', 'email', 'phone', 'list', 'niche', 'country'].map((key) => ({ [key]: new RegExp(q, 'i') }));
  const [rows, counts, touches, settings] = await Promise.all([
    Prospect.find({ ...filter, ...views[show] }).populate('by touches.by', 'name').populate('lead', 'clientName status').sort(ORDER[show]).limit(PAGE).lean(),
    Promise.all(Object.entries(views).map(async ([key, view]) => [key, await Prospect.countDocuments({ ...filter, ...view })])),
    touchesIn(owner, `${today.slice(0, 7)}-01`, today, manages ? person : req.user._id),
    settingsFor(owner),
  ]);
  return {
    today, manages, people, show, prospects: rows, counts: Object.fromEntries(counts), niches: settings.niches, followUpDays: settings.followUpDays, outreachDays: settings.outreachDays, outreachTries: settings.outreachTries,
    stats: { today: measureTouches(touches.filter((t) => t.day === today)), month: measureTouches(touches) },
  };
}));

router.post('/', route(async (req) => {
  const prospect = read(req, new Prospect({ owner: req.companyOwnerId, by: await readPerson(req, req.body.by) }));
  await mustBeNew(req.companyOwnerId, prospect);
  await prospect.save();
  return { _id: prospect._id };
}, 201));

router.patch('/:id', route(async (req) => {
  const prospect = await find(req);
  read(req, prospect);
  if (req.body.by && runsBd(req.user)) prospect.by = await readPerson(req, req.body.by);
  await mustBeNew(req.companyOwnerId, prospect);
  await prospect.save();
  return null;
}));

// One message or call, and what comes next. Interested makes them a lead, with everything that is known already.
router.post('/:id/touches', route(async (req) => {
  const prospect = await find(req);
  mustBeOpen(prospect);
  const { channel, outcome } = req.body;
  if (!HAPPENS[channel]) throw fail(400, 'Choose how you reached them.');
  if (![...HAPPENS[channel], ...ENDS].includes(outcome)) throw fail(400, 'Choose what happened.');
  noPasswords(req.body.text);
  const today = todayKey();
  const touch = { day: readDay(req.body.day, { past: true }) || today, by: req.user._id, channel, outcome, text: req.body.text || '' };
  const settings = await settingsFor(req.companyOwnerId);

  if (outcome === 'interested') {
    const lead = new Lead({
      owner: req.companyOwnerId, team: 'outreach', bd: prospect.by || req.user._id, prospect: prospect._id, source: channel, clientName: prospect.name,
      country: prospect.country, niche: prospect.niche, title: String(req.body.title || '').trim() || prospect.company, link: prospect.website,
      proposalSentOn: prospect.touches[0]?.day || null, repliedOn: touch.day, lastContactOn: touch.day, followUpOn: addDays(today, settings.followUpDays), status: 'engaging',
      notes: touch.text.trim() ? [{ day: touch.day, by: req.user._id, text: touch.text }] : [],
    });
    await lead.validate();
    // First come, first served: pressing twice makes one lead.
    const claimed = await Prospect.updateOne({ _id: prospect._id, status: 'open' }, { $set: { status: 'lead', lead: lead._id, closedOn: today, nextOn: null }, $push: { touches: touch } });
    if (!claimed.modifiedCount) throw fail(409, 'They are already among the leads.');
    await lead.save();
    leadEvent('answered', lead, req.user);
    return { lead: lead._id };
  }

  prospect.touches.push(touch);
  if (ENDS.includes(outcome)) prospect.set({ status: 'closed', closedWhy: outcome, closedOn: today, nextOn: null });
  else {
    const nextOn = readDay(req.body.nextOn) || addDays(today, settings.outreachDays);
    if (nextOn < today) throw fail(400, 'The next try cannot be in the past.');
    prospect.nextOn = nextOn;
  }
  await prospect.save();
  return { lead: null };
}, 201));

router.post('/:id/close', route(async (req) => {
  const prospect = await find(req);
  mustBeOpen(prospect);
  if (!Prospect.CLOSED.includes(req.body.closedWhy)) throw fail(400, 'Choose why.');
  prospect.set({ status: 'closed', closedWhy: req.body.closedWhy, closedOn: todayKey(), nextOn: null });
  await prospect.save();
  return null;
}));

router.post('/:id/reopen', route(async (req) => {
  const prospect = await find(req);
  if (prospect.status !== 'closed') throw fail(409, 'This one is not closed.');
  if (prospect.closedWhy === 'stop' && !runsBd(req.user)) throw fail(403, 'They asked us not to contact them. Only the BD Manager can open it again.');
  prospect.set({ status: 'open', closedWhy: '', closedOn: null, nextOn: todayKey() });
  await prospect.save();
  return null;
}));

// Somebody who asked us to stop stays, so that nobody adds them again.
router.delete('/:id', managersOnly, route(async (req) => {
  const prospect = await find(req);
  if (prospect.lead) throw fail(409, 'A lead came from this person, so they have to stay on the list.');
  if (prospect.closedWhy === 'stop') throw fail(409, 'They asked us not to contact them. They stay here, so that nobody adds them again.');
  await prospect.deleteOne();
  return null;
}));

module.exports = router;
