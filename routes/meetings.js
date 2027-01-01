// Meetings with the founder. BDs book them for clients and managers to talk something over, inside the founder's free hours.
const express = require('express');
const Lead = require('../models/Lead');
const Meeting = require('../models/Meeting');
const MeetingSetting = require('../models/MeetingSetting');
const Project = require('../models/Project');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { mine, worksInBd } = require('../utils/bd/access');
const { TIME_ZONE, addDays, companyTimeToDate, isDateKey, todayKey } = require('../utils/calendar');
const { readLink } = require('../utils/links');
const { fail, isFounder, kindsFor, route, same, takesPart, visible } = require('../utils/meetings/access');
const { syncLead } = require('../utils/meetings/leads');
const { MINUTE, settingsFor, timesFor, whenText } = require('../utils/meetings/times');
const { tellUsers } = require('../utils/notify');
const { findProject, followsProjects, pick, projectFilter } = require('../utils/projects/access');

const { MINUTES } = Meeting;
const DAY = 24 * 60 * MINUTE;
const KEPT_DAYS = 180; // how far back the page looks
const TAKEN = 'Somebody has just booked this time. Choose another one.';

const router = express.Router();
router.use(protect);
router.get('/count', route(async (req) => ({ waiting: isFounder(req.user) ? await Meeting.countDocuments({ owner: req.companyOwnerId, status: 'asked', start: { $gt: new Date() } }) : 0 })));
router.use((req, res, next) => (takesPart(req.user) ? next() : next(fail(403, 'Only managers and the BD team can book meetings.'))));
const founderOnly = (req, res, next) => (isFounder(req.user) ? next() : next(fail(403, 'Only the founder can do this.')));

const tell = (meeting, users, title, message, user) => tellUsers(meeting.owner, users.filter((u) => !same(u, user)), { title, message, link: `/meetings?open=${meeting._id}` });
const isOpen = (m) => m.held && m.end > new Date();

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const founder = isFounder(req.user);
  const kinds = kindsFor(req.user);
  const [host, setting, meetings, leads, projects] = await Promise.all([
    User.findById(owner).select('name').lean(),
    settingsFor(owner),
    Meeting.find({ ...visible(req.user, owner), start: { $gt: new Date(Date.now() - KEPT_DAYS * DAY) } }).select('-cells').populate('by', 'name role').populate('lead', 'clientName').populate('project', 'name').sort('start').limit(1000).lean(),
    kinds.includes('client') ? Lead.find({ ...mine(req, 'bd'), status: { $in: Lead.OPEN } }).select('clientName title').sort('clientName').lean() : [],
    !founder && followsProjects(req.user) ? Project.find({ ...(await projectFilter(req)), status: 'active' }).select('name clientName').sort('name').lean() : [],
  ]);
  return {
    now: new Date(), zone: TIME_ZONE, host: host?.name || 'the founder', founder, kinds, minutes: MINUTES, bookable: setting.hours.length > 0, confirm: setting.confirm, standingLink: !!setting.link,
    meetings: meetings.map((m) => ({ ...m, link: m.place === 'online' ? m.link || setting.link : '', ownLink: m.link, mine: same(m.by, req.user), opensLead: !!m.lead && worksInBd(req.user), can: { change: isOpen(m), answer: founder && m.status === 'asked' && m.end > new Date() } })),
    leads,
    projects,
    ...(founder && { setting: { ...pick(setting, ['hours', 'gap', 'notice', 'ahead', 'confirm', 'link']), busy: setting.busy.filter((b) => b.end > new Date()).sort((a, b) => a.start - b.start) } }),
  };
}));

const readMinutes = (value) => {
  const minutes = Number(value);
  if (!MINUTES.includes(minutes)) throw fail(400, 'Choose how long it takes.');
  return minutes;
};
const find = async (req, id = req.params.id) => {
  const meeting = await Meeting.findOne({ $and: [visible(req.user, req.companyOwnerId), { _id: id }] });
  if (!meeting) throw fail(404, 'This meeting is not there any more, or it is not yours.');
  return meeting;
};
const findOpen = async (req) => {
  const meeting = await find(req);
  if (!isOpen(meeting)) throw fail(409, meeting.held ? 'This meeting is over.' : 'This meeting was called off.');
  return meeting;
};

// The times somebody can choose from, as the moments they start.
router.get('/times', route(async (req) => {
  const except = req.query.except ? (await find(req, String(req.query.except)))._id : null;
  return (await timesFor(req.companyOwnerId, readMinutes(req.query.minutes), except)).map((at) => new Date(at));
}));

async function readStart(req, minutes, except) {
  const start = new Date(req.body.start || NaN);
  if (Number.isNaN(start.getTime())) throw fail(400, 'Choose a day and a time.');
  if (isFounder(req.user)) {
    // The founder can also meet outside the hours others can book.
    if (start <= new Date()) throw fail(400, 'Choose a time that is still to come.');
    if (start % (15 * MINUTE)) throw fail(400, 'Choose a time on a quarter of an hour.');
  } else if (!(await timesFor(req.companyOwnerId, minutes, except)).includes(start.getTime())) throw fail(409, 'This time is not free any more. Choose another one.');
  return { start, end: new Date(start.getTime() + minutes * MINUTE) };
}
const save = (meeting) => meeting.save().catch((err) => { throw err.code === 11000 ? fail(409, TAKEN) : err; });

// The same fields can be changed later. Times and clients have their own rules.
function readDetails(req, meeting) {
  meeting.set(pick(req.body, ['title', 'text', 'place']));
  if (req.body.link !== undefined) meeting.link = readLink(req.body.link);
  if (meeting.kind !== 'client') return;
  if (req.body.clientZone !== undefined) {
    const zone = String(req.body.clientZone || '');
    try { if (zone) new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { throw fail(400, "Choose the client's time zone from the list."); }
    meeting.clientZone = zone;
  }
}

router.post('/', route(async (req) => {
  const { kind } = req.body;
  if (isFounder(req.user)) throw fail(400, 'To keep time for yourself, block it.');
  if (!kindsFor(req.user).includes(kind)) throw fail(400, 'Choose who the meeting is with.');
  const minutes = readMinutes(req.body.minutes);
  const setting = await settingsFor(req.companyOwnerId);
  const meeting = new Meeting({ owner: req.companyOwnerId, by: req.user._id, kind, status: setting.confirm ? 'asked' : 'booked' });
  readDetails(req, meeting);
  if (req.body.project) {
    const project = await findProject(req, req.body.project);
    meeting.set({ project: project._id, clientName: kind === 'client' ? project.clientName || project.name : '' });
  } else if (kind === 'client' && req.body.lead) {
    const lead = await Lead.findOne({ _id: req.body.lead, ...mine(req, 'bd'), status: { $in: Lead.OPEN } }).select('clientName').lean();
    if (!lead) throw fail(400, 'Choose a client from the list.');
    meeting.set({ lead: lead._id, clientName: lead.clientName });
  } else if (kind === 'client') {
    meeting.clientName = req.body.clientName;
    if (!meeting.clientName) throw fail(400, "Write the client's name.");
  }
  meeting.set(await readStart(req, minutes));
  await save(meeting);
  await syncLead(meeting.lead);
  const what = setting.confirm ? 'asks for a meeting' : 'booked a meeting';
  await tell(meeting, [meeting.owner], `${req.user.name} ${what}: ${meeting.title}`, [whenText(meeting.start), meeting.clientName && `with ${meeting.clientName}`].filter(Boolean).join(', '), req.user);
  return { _id: meeting._id, status: meeting.status };
}, 201));

router.patch('/:id', route(async (req) => {
  const meeting = await findOpen(req);
  readDetails(req, meeting);
  const changed = meeting.isModified('link') || meeting.isModified('place') || meeting.isModified('title') || meeting.isModified('text');
  await save(meeting);
  if (changed) await tell(meeting, [meeting.owner, meeting.by], `Changed by ${req.user.name}: ${meeting.title}`, whenText(meeting.start), req.user);
  return null;
}));

router.post('/:id/move', route(async (req) => {
  const meeting = await findOpen(req);
  const before = whenText(meeting.start);
  const { confirm } = await settingsFor(req.companyOwnerId);
  meeting.set({ ...(await readStart(req, readMinutes(req.body.minutes), meeting._id)), remindedAt: null, status: isFounder(req.user) || !confirm ? 'booked' : 'asked' });
  await save(meeting);
  await syncLead(meeting.lead);
  await tell(meeting, [meeting.owner, meeting.by], `${meeting.status === 'asked' ? 'New time to confirm' : 'Moved'}: ${meeting.title}`, `From ${before} to ${whenText(meeting.start)}, by ${req.user.name}.`, req.user);
  return { status: meeting.status };
}));

const close = async (req, meeting, status) => {
  const answer = String(req.body.text || '').trim();
  if (!answer) throw fail(400, 'Say why, so they know what to do next.');
  meeting.set({ status, answer, closedBy: req.user._id });
  await save(meeting);
  await syncLead(meeting.lead);
  await tell(meeting, [meeting.owner, meeting.by], `${status === 'declined' ? 'Not possible' : 'Called off'}: ${meeting.title}`, `${whenText(meeting.start)}. ${req.user.name}: ${answer}`, req.user);
  return null;
};

router.post('/:id/answer', founderOnly, route(async (req) => {
  const meeting = await findOpen(req);
  if (meeting.status !== 'asked') throw fail(409, 'This meeting is already confirmed.');
  if (req.body.ok !== true) return close(req, meeting, 'declined');
  meeting.status = 'booked';
  await save(meeting);
  await syncLead(meeting.lead);
  await tell(meeting, [meeting.by], `Confirmed: ${meeting.title}`, whenText(meeting.start), req.user);
  return null;
}));

router.post('/:id/cancel', route(async (req) => close(req, await findOpen(req), 'cancelled')));

// ── The founder's own times ─────────────────────────────────────────────────
router.put('/settings', founderOnly, route(async (req) => {
  const data = pick(req.body, ['gap', 'notice', 'ahead', 'confirm', 'hours']);
  if (req.body.link !== undefined) data.link = readLink(req.body.link);
  if (data.hours && (!Array.isArray(data.hours) || data.hours.length > 21)) throw fail(400, 'Choose at most three times a day.');
  if (data.hours?.some((h) => h.from === h.to)) throw fail(400, 'The end cannot be the same as the start.');
  const setting = (await MeetingSetting.findOne({ owner: req.companyOwnerId })) || new MeetingSetting({ owner: req.companyOwnerId });
  setting.set(data);
  await setting.save();
  return null;
}));

// Time nobody can book: whole days, or some hours. Meetings already in it stay, and are counted in the answer.
router.post('/busy', founderOnly, route(async (req) => {
  const { from, to, fromTime, toTime, note } = req.body;
  const last = to || from;
  if (!isDateKey(from) || !isDateKey(last)) throw fail(400, 'Choose a day.');
  if (last < from) throw fail(400, 'The last day cannot be before the first.');
  const at = (day, time) => companyTimeToDate(`${day}T${time}:00`);
  const clock = (time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const hours = !!(fromTime || toTime);
  if (hours && !(clock(fromTime) && clock(toTime))) throw fail(400, 'Choose both times.');
  const start = at(from, hours ? fromTime : '00:00');
  const end = hours ? at(last, toTime) : at(addDays(last, 1), '00:00');
  if (end <= start) throw fail(400, 'It has to end after it starts.');
  if (end <= new Date() || from > addDays(todayKey(), 366)) throw fail(400, 'Choose a day in the coming year.');
  const setting = (await MeetingSetting.findOne({ owner: req.companyOwnerId })) || new MeetingSetting({ owner: req.companyOwnerId });
  setting.busy = [...setting.busy.filter((b) => b.end > new Date()), { start, end, note }];
  if (setting.busy.length > 100) throw fail(409, 'Remove some blocked times first.');
  await setting.save();
  return { meetings: await Meeting.countDocuments({ owner: req.companyOwnerId, held: true, start: { $lt: end }, end: { $gt: start } }) };
}, 201));
router.delete('/busy/:id', founderOnly, route(async (req) => {
  await MeetingSetting.updateOne({ owner: req.companyOwnerId }, { $pull: { busy: { _id: req.params.id } } });
  return null;
}));

module.exports = router;
