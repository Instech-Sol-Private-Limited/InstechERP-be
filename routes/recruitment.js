// Hiring: a position is requested, opened, and filled from its candidates.
const express = require('express');
const Candidate = require('../models/Candidate');
const Employee = require('../models/Employee');
const JobOpening = require('../models/JobOpening');
const User = require('../models/User');
const { protect, restrictTo } = require('../middleware/auth');
const { fail, finalSay, hrOnly, pick, route, runsHr, same } = require('../utils/hr/access');
const { designationNamed, designationsOf } = require('../utils/hr/designations');
const { startJourney } = require('../utils/hr/journeys');
const { tryEmail } = require('../utils/hr/companyEmail');
const { openLogin } = require('../utils/hr/logins');
const { addMonths, isDateKey, todayKey } = require('../utils/calendar');
const { emitEvent } = require('../utils/events');
const { employeeEvent } = require('../utils/recordEvents');
const { MANAGER_ROLES, hasFullAccess } = require('../utils/roles');
const { canSeeSalaries } = require('../utils/salaryAccess');

const router = express.Router();
router.use(protect, restrictTo('superadmin', ...MANAGER_ROLES));

const IN_PROGRESS = ['applied', 'screening', 'interview', 'assessment', 'offer'];
const INTERVIEWER_ROLES = ['superadmin', ...MANAGER_ROLES];

// HR sees everything. A manager sees positions for their team, and candidates they interview.
const leadsOpening = (user, opening) => same(opening.manager, user) || same(opening.requestedBy, user);
const interviews = (user, candidate) => candidate.interviews.some((i) => i.status === 'planned' && i.interviewers.some((p) => same(p, user)));

function openingFor(user, opening) {
  const row = opening.toObject ? opening.toObject() : { ...opening };
  if (!canSeeSalaries(user)) {
    delete row.salaryMin;
    delete row.salaryMax;
  }
  return row;
}

function candidateFor(user, candidate) {
  const row = candidate.toObject ? candidate.toObject() : { ...candidate };
  if (!canSeeSalaries(user)) {
    delete row.expectedSalary;
    delete row.notes; // HR's own notes and the offer text can mention pay
    row.offer = { status: row.offer?.status || 'none', joiningDate: row.offer?.joiningDate || '' };
  }
  // An interviewer scores first and compares afterwards.
  const mustScore = interviews(user, candidate) && !row.scorecards.some((s) => same(s.by, user));
  return { ...row, mustScore, scorecardCount: row.scorecards.length, scorecards: mustScore ? [] : row.scorecards };
}

const populateCandidate = (query) => query.populate('interviews.interviewers scorecards.by stages.by', 'name');
const eventFor = (req, candidate, data = {}, people) => ({
  owner: req.companyOwnerId, actor: req.user._id, employee: candidate.employee || null, record: { kind: 'candidate', id: candidate._id, label: candidate.name }, data, ...(people && { people }),
});
const openingEvent = (req, opening) => ({
  owner: req.companyOwnerId, actor: req.user._id, employee: null, record: { kind: 'opening', id: opening._id, label: opening.title }, data: { department: opening.department, positions: opening.positions }, people: { requester: [opening.requestedBy] },
});

// ── Positions ───────────────────────────────────────────────────────────────
router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const [openings, candidates] = await Promise.all([
    JobOpening.find({ owner }).populate('manager requestedBy answeredBy', 'name role').sort('-createdAt').lean(),
    populateCandidate(Candidate.find({ owner })).sort('-createdAt').lean(),
  ]);
  const everything = runsHr(req.user);
  const leads = new Set(openings.filter((o) => everything || leadsOpening(req.user, o)).map((o) => String(o._id)));
  const seen = candidates.filter((c) => leads.has(String(c.opening)) || interviews(req.user, c));
  const shown = openings.filter((o) => leads.has(String(o._id)) || seen.some((c) => same(c.opening, o)));
  return {
    openings: shown.map((o) => ({ ...openingFor(req.user, o), leads: leads.has(String(o._id)) })),
    candidates: seen.map((c) => candidateFor(req.user, c)),
  };
}));

router.get('/options', route(async (req) => {
  const [designations, staff, departments] = await Promise.all([
    designationsOf(req.companyOwnerId),
    User.find({ $or: [{ companyOwner: req.companyOwnerId }, { _id: req.companyOwnerId }], role: { $in: INTERVIEWER_ROLES }, status: 'active' }).select('name role').sort('name').lean(),
    Employee.distinct('department', { owner: req.companyOwnerId, status: 'active' }),
  ]);
  return { designations: designations.filter((d) => d.active).map((d) => pick(d, ['_id', 'name', 'department', 'role'])), managers: staff.filter((s) => MANAGER_ROLES.includes(s.role)), interviewers: staff, departments: [...new Set([...departments, ...designations.map((d) => d.department)])].filter(Boolean).sort() };
}));

const OPENING_FIELDS = ['title', 'designation', 'department', 'manager', 'positions', 'employmentType', 'location', 'reason', 'why', 'description', 'criteria', 'neededBy'];
async function readOpening(req) {
  const data = pick(req.body, canSeeSalaries(req.user) ? [...OPENING_FIELDS, 'salaryMin', 'salaryMax'] : OPENING_FIELDS);
  if (data.criteria) data.criteria = [...new Set([].concat(data.criteria).map((c) => String(c).trim()).filter(Boolean))].slice(0, 12);
  if (data.manager !== undefined) {
    data.manager = data.manager || null;
    if (data.manager && !(await User.exists({ _id: data.manager, companyOwner: req.companyOwnerId, role: { $in: MANAGER_ROLES } }))) throw fail(404, 'Manager not found.');
  }
  if (data.designation !== undefined) {
    data.designation = data.designation || null;
    if (data.designation && !(await designationsOf(req.companyOwnerId)).some((d) => same(d, data.designation))) throw fail(404, 'Choose a designation from the list.');
  }
  for (const key of ['salaryMin', 'salaryMax']) if (data[key] === '') data[key] = null;
  if (data.salaryMin && data.salaryMax && Number(data.salaryMin) > Number(data.salaryMax)) throw fail(400, 'The lowest salary is above the highest.');
  return data;
}

// Manager > HR > Operations Manager. Each skips the steps before their own.
router.post('/openings', route(async (req) => {
  const data = await readOpening(req);
  if (!runsHr(req.user)) data.manager = req.user._id;
  const status = hasFullAccess(req.user) ? 'open' : runsHr(req.user) ? 'with_operations' : 'with_hr';
  const opening = await JobOpening.create({ ...data, owner: req.companyOwnerId, requestedBy: req.user._id, status, ...(status === 'open' && { answeredBy: req.user._id, openedAt: new Date() }) });
  emitEvent(status === 'open' ? 'hr.opening.approved' : 'hr.opening.requested', openingEvent(req, opening));
  if (status === 'with_operations') emitEvent('hr.opening.passed', openingEvent(req, opening));
  return openingFor(req.user, opening);
}, 201));

const findOpening = async (req, id = req.params.id) => {
  const opening = await JobOpening.findOne({ _id: id, owner: req.companyOwnerId });
  if (!opening || !(runsHr(req.user) || leadsOpening(req.user, opening))) throw fail(404, 'Position not found.');
  return opening;
};

router.patch('/openings/:id', route(async (req) => {
  const opening = await findOpening(req);
  if (!runsHr(req.user) && opening.status !== 'with_hr') throw fail(409, 'HR is already working on this. Ask them to change it.');
  const data = await readOpening(req);
  if (!runsHr(req.user)) delete data.manager;
  // What the Operations Manager approved stays as approved, unless they change it themselves.
  const approved = ['open', 'paused'].includes(opening.status) && !hasFullAccess(req.user);
  const grows = (data.positions !== undefined && Number(data.positions) > opening.positions) || (data.salaryMax !== undefined && (Number(data.salaryMax) || Infinity) > (opening.salaryMax || Infinity));
  if (approved && grows) throw fail(403, 'More positions or a higher salary need the Operations Manager.');
  opening.set(data);
  await opening.save();
  return openingFor(req.user, opening);
}));

// HR passes a request on, the Operations Manager opens it, and either can turn it down.
router.post('/openings/:id/answer', hrOnly, route(async (req) => {
  const opening = await findOpening(req);
  const waiting = opening.status;
  if (!['with_hr', 'with_operations'].includes(waiting)) throw fail(409, 'This request has already been answered.');
  if (waiting === 'with_operations' && !hasFullAccess(req.user)) throw fail(403, 'This is waiting for the Operations Manager.');
  const comment = String(req.body.comment || '').trim().slice(0, 500);
  if (req.body.approve !== true && !comment) throw fail(400, 'Say why, so they know what to change.');
  const status = req.body.approve !== true ? 'rejected' : hasFullAccess(req.user) ? 'open' : 'with_operations';
  const updated = await JobOpening.findOneAndUpdate({ _id: opening._id, status: waiting }, { $set: { status, answer: comment, answeredBy: req.user._id, ...(status === 'open' && { openedAt: new Date() }), ...(status === 'rejected' && { closedAt: new Date() }) } }, { new: true });
  if (!updated) throw fail(409, 'Someone else has just answered this. Refresh and look again.');
  emitEvent({ open: 'hr.opening.approved', with_operations: 'hr.opening.passed', rejected: 'hr.opening.rejected' }[status], openingEvent(req, updated));
  return openingFor(req.user, updated);
}));

router.post('/openings/:id/status', hrOnly, route(async (req) => {
  const opening = await findOpening(req);
  const { status } = req.body;
  const allowed = { open: ['paused', 'closed'], paused: ['open', 'closed'], filled: ['open'], closed: ['open'] }[opening.status] || [];
  if (!allowed.includes(status) || (status === 'open' && !opening.openedAt)) throw fail(409, 'This position cannot be changed to that.');
  if (status === 'open' && opening.status !== 'paused' && !hasFullAccess(req.user)) throw fail(403, 'Opening a position again needs the Operations Manager.');
  opening.set({ status, closedAt: status === 'closed' ? new Date() : null });
  await opening.save();
  return openingFor(req.user, opening);
}));

router.delete('/openings/:id', route(async (req) => {
  const opening = await findOpening(req);
  if (!runsHr(req.user) && opening.status !== 'with_hr') throw fail(409, 'HR is already working on this. Ask them to close it.');
  if (await Candidate.exists({ opening: opening._id })) throw fail(409, 'This position has candidates. Close it instead.');
  await opening.deleteOne();
  return null;
}));

// ── Candidates ──────────────────────────────────────────────────────────────
const CANDIDATE_FIELDS = ['name', 'email', 'phone', 'source', 'referredBy', 'cvLink', 'portfolioLink', 'noticeDays', 'appliedOn'];
const readCandidate = (req) => {
  const data = pick(req.body, canSeeSalaries(req.user) ? [...CANDIDATE_FIELDS, 'expectedSalary', 'notes'] : CANDIDATE_FIELDS);
  for (const key of ['noticeDays', 'expectedSalary']) if (data[key] === '') data[key] = null;
  if (data.appliedOn !== undefined && (!isDateKey(data.appliedOn) || data.appliedOn > todayKey())) throw fail(400, 'Choose the date they applied.');
  return data;
};

router.post('/candidates', route(async (req) => {
  const opening = await findOpening(req, req.body.opening);
  if (opening.status !== 'open') throw fail(409, 'This position is not open.');
  const data = { appliedOn: todayKey(), ...readCandidate(req) };
  if (data.email && (await Candidate.exists({ opening: opening._id, email: String(data.email).trim().toLowerCase() }))) throw fail(409, 'Someone with this email has already applied for this position.');
  const candidate = await Candidate.create({ ...data, owner: req.companyOwnerId, opening: opening._id, stages: [{ stage: 'applied', at: new Date(), by: req.user._id }] });
  emitEvent('hr.candidate.added', eventFor(req, candidate, { position: opening.title, source: candidate.source }));
  return candidateFor(req.user, candidate);
}, 201));

const findCandidate = async (req) => {
  const candidate = await Candidate.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  const opening = candidate && (await JobOpening.findById(candidate.opening));
  if (!candidate || !opening || !(runsHr(req.user) || leadsOpening(req.user, opening) || interviews(req.user, candidate))) throw fail(404, 'Candidate not found.');
  return { candidate, opening };
};
const stillOpen = ({ candidate }) => {
  if (!IN_PROGRESS.includes(candidate.stage)) throw fail(409, `This candidate is already ${candidate.stage}.`);
};

const moveTo = (req, candidate, stage, reason = '') => {
  candidate.set({ stage, stageReason: reason });
  candidate.stages.push({ stage, at: new Date(), by: req.user._id });
};
// Nothing about the salary goes along.
const offerEvent = (req, what, { candidate, opening }) => emitEvent(`hr.offer.${what}`, eventFor(req, candidate, { position: opening.title }, { preparer: candidate.offer.preparedBy }));
const announceStage = (req, { candidate, opening }) => emitEvent('hr.candidate.stage_changed', eventFor(req, candidate, { stage: candidate.stage, position: opening.title }));

router.patch('/candidates/:id', hrOnly, route(async (req) => {
  const { candidate } = await findCandidate(req);
  candidate.set(readCandidate(req));
  await candidate.save();
  return null;
}));

router.post('/candidates/:id/stage', hrOnly, route(async (req) => {
  const found = await findCandidate(req);
  const { candidate } = found;
  const { stage } = req.body;
  const reason = String(req.body.reason || '').trim().slice(0, 500);
  if (candidate.stage === 'hired') throw fail(409, 'This candidate has already been hired.');
  if (stage === 'offer') throw fail(400, 'Prepare an offer to move someone to this stage.');
  if (stage === 'hired') throw fail(400, 'Use Hire once the offer is accepted.');
  if (!Candidate.STAGES.includes(stage) || stage === candidate.stage) throw fail(400, 'Choose another stage.');
  if (['rejected', 'withdrawn'].includes(stage) && !reason) throw fail(400, 'Write down the reason.');
  // An offer that was never answered does not survive a step back.
  if (['waiting', 'approved', 'sent'].includes(candidate.offer.status)) candidate.offer.status = 'none';
  moveTo(req, candidate, stage, reason);
  await candidate.save();
  announceStage(req, found);
  return null;
}));

router.post('/candidates/:id/interviews', hrOnly, route(async (req) => {
  const found = await findCandidate(req);
  stillOpen(found);
  const { candidate } = found;
  const at = new Date(req.body.at);
  if (!req.body.at || Number.isNaN(at.getTime())) throw fail(400, 'Choose when the interview is.');
  const interviewers = [...new Set([].concat(req.body.interviewers || []).map(String))];
  if (!interviewers.length) throw fail(400, 'Choose at least one interviewer.');
  const known = await User.countDocuments({ _id: { $in: interviewers }, $or: [{ companyOwner: req.companyOwnerId }, { _id: req.companyOwnerId }], role: { $in: INTERVIEWER_ROLES }, status: 'active' });
  if (known !== interviewers.length) throw fail(404, 'One of these interviewers is not available any more.');
  candidate.interviews.push({ ...pick(req.body, ['title', 'place']), at, interviewers });
  const moves = ['applied', 'screening'].includes(candidate.stage);
  if (moves) moveTo(req, candidate, 'interview');
  await candidate.save();
  emitEvent('hr.interview.scheduled', eventFor(req, candidate, { position: found.opening.title, date: todayKey(at) }, { interviewer: interviewers }));
  if (moves) announceStage(req, found);
  return null;
}, 201));

router.delete('/candidates/:id/interviews/:interview', hrOnly, route(async (req) => {
  const { candidate } = await findCandidate(req);
  const interview = candidate.interviews.id(req.params.interview);
  if (!interview) throw fail(404, 'Interview not found.');
  interview.status = 'cancelled';
  await candidate.save();
  return null;
}));

// Your own scorecard. Saving again replaces it.
router.put('/candidates/:id/scorecard', route(async (req) => {
  const found = await findCandidate(req);
  stillOpen(found);
  const { candidate } = found;
  const scores = (Array.isArray(req.body.scores) ? req.body.scores : []).filter((s) => s?.criterion && s.score).slice(0, 12).map((s) => ({ criterion: String(s.criterion), score: Number(s.score), evidence: String(s.evidence || '') }));
  if (scores.some((s) => !s.evidence.trim())) throw fail(400, 'Write what they said or did for each score.');
  const card = { by: req.user._id, at: new Date(), scores, ...pick(req.body, ['recommendation', 'notes']) };
  const mine = candidate.scorecards.findIndex((s) => same(s.by, req.user));
  if (mine >= 0) candidate.scorecards.set(mine, card);
  else candidate.scorecards.push(card);
  await candidate.save();
  return null;
}));

// ── Offer and hiring ────────────────────────────────────────────────────────
router.post('/candidates/:id/offer', hrOnly, route(async (req) => {
  const found = await findCandidate(req);
  stillOpen(found);
  const { candidate, opening } = found;
  if (opening.status !== 'open') throw fail(409, 'This position is not open.');
  if (candidate.offer.status === 'accepted') throw fail(409, 'The offer is already accepted.');
  const salary = Number(req.body.salary);
  if (!(salary > 0)) throw fail(400, 'Enter the monthly salary.');
  if (!isDateKey(req.body.joiningDate)) throw fail(400, 'Choose the joining date.');
  const final = hasFullAccess(req.user);
  candidate.offer = { ...pick(req.body, ['joiningDate', 'probationMonths', 'terms']), salary, status: final ? 'approved' : 'waiting', preparedBy: req.user._id, approvedBy: final ? req.user._id : null };
  const moves = candidate.stage !== 'offer';
  if (moves) moveTo(req, candidate, 'offer');
  await candidate.save();
  if (moves) announceStage(req, found);
  if (!final) offerEvent(req, 'waiting', found);
  return null;
}));

router.post('/candidates/:id/offer/answer', finalSay, route(async (req) => {
  const found = await findCandidate(req);
  const { candidate } = found;
  if (candidate.offer.status !== 'waiting') throw fail(409, 'This offer is not waiting for approval.');
  const comment = String(req.body.comment || '').trim();
  if (req.body.approve === true) candidate.set({ 'offer.status': 'approved', 'offer.approvedBy': req.user._id, 'offer.comment': '' });
  else {
    if (!comment) throw fail(400, 'Say what should change.');
    candidate.set({ 'offer.status': 'none', 'offer.comment': comment.slice(0, 500) });
  }
  await candidate.save();
  offerEvent(req, req.body.approve === true ? 'approved' : 'returned', found);
  return null;
}));

// What happened after approval: it was sent, and the candidate said yes or no.
router.post('/candidates/:id/offer/status', hrOnly, route(async (req) => {
  const found = await findCandidate(req);
  const { candidate } = found;
  const { status } = req.body;
  const allowed = { approved: ['sent'], sent: ['accepted', 'declined'] }[candidate.offer.status] || [];
  if (!allowed.includes(status)) throw fail(409, 'The offer is not at that step.');
  candidate.offer.status = status;
  if (status !== 'sent') candidate.offer.answeredAt = new Date();
  if (status === 'declined') moveTo(req, candidate, 'withdrawn', String(req.body.reason || '').trim().slice(0, 500) || 'Declined the offer');
  await candidate.save();
  if (status === 'declined') announceStage(req, found);
  return null;
}));

// Turns an accepted offer into an employee with an onboarding list.
router.post('/candidates/:id/hire', hrOnly, route(async (req) => {
  const { candidate, opening } = await findCandidate(req);
  if (candidate.stage !== 'offer' || candidate.offer.status !== 'accepted') throw fail(409, 'The offer has to be accepted first.');
  if (candidate.email && (await Employee.exists({ owner: req.companyOwnerId, email: candidate.email, status: 'active' }))) throw fail(409, 'An active employee already has this email.');
  const { joiningDate, probationMonths, salary } = candidate.offer;
  const designation = opening.designation ? (await designationsOf(req.companyOwnerId)).find((d) => same(d, opening.designation)) : await designationNamed(req.companyOwnerId, opening.title);
  const now = new Date();
  // Claimed first, so two clicks cannot create two employees.
  const claimed = await Candidate.findOneAndUpdate(
    { _id: candidate._id, stage: 'offer' },
    { $set: { stage: 'hired', stageReason: '', hiredAt: now }, $push: { stages: { stage: 'hired', at: now, by: req.user._id } } },
    { new: true },
  );
  if (!claimed) throw fail(409, 'Someone else has just changed this candidate. Refresh and look again.');
  let employee;
  try {
    employee = await Employee.create({
      owner: req.companyOwnerId,
      employeeName: candidate.name,
      email: candidate.email,
      contactNumber: candidate.phone,
      designation: designation?.name || opening.title,
      designationRef: designation?._id || null,
      department: opening.department || designation?.department || '',
      manager: opening.manager,
      workLocation: opening.location,
      employmentType: opening.employmentType,
      dateOfJoining: new Date(joiningDate),
      probationEndsOn: probationMonths ? new Date(addMonths(joiningDate, probationMonths)) : null,
      basicSalary: salary,
    });
    await Candidate.updateOne({ _id: candidate._id }, { employee: employee._id });
  } catch (err) {
    await Candidate.updateOne({ _id: candidate._id }, { $set: { stage: 'offer', hiredAt: null }, $pop: { stages: 1 } });
    throw err;
  }
  claimed.employee = employee._id;
  // The answer has the one-time password, which is not kept anywhere.
  const made = await tryEmail({ employee, wanted: req.body.wantedEmail, actor: req.user });
  employee = made.employee;
  // Without the company email they were meant to get, the login waits: it would be made with a private address.
  const login = made.result?.state === 'failed' ? null : await openLogin({ employee, actor: req.user });
  const journey = await startJourney({ owner: req.companyOwnerId, user: req.user, kind: 'onboarding', employee, date: joiningDate });
  if ((await Candidate.countDocuments({ opening: opening._id, stage: 'hired' })) >= opening.positions) await JobOpening.updateOne({ _id: opening._id }, { status: 'filled', closedAt: now });
  employeeEvent('people.employee_added', employee, { owner: req.companyOwnerId, actor: req.user._id });
  announceStage(req, { candidate: claimed, opening });
  emitEvent('hr.candidate.hired', eventFor(req, claimed, { position: opening.title, joiningDate }));
  return { employee: employee._id, journey: journey._id, login, companyEmail: made.result };
}));

router.delete('/candidates/:id', hrOnly, route(async (req) => {
  const { candidate } = await findCandidate(req);
  if (candidate.stage === 'hired') throw fail(409, 'This person was hired, so their application is kept.');
  await candidate.deleteOne();
  return null;
}));

module.exports = router;
