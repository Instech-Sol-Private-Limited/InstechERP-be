// Training: HR and managers give it, employees do it or ask for it, and HR or the manager confirms what was learned.
const express = require('express');
const Employee = require('../models/Employee');
const Training = require('../models/Training');
const User = require('../models/User');
const { protect, restrictTo } = require('../middleware/auth');
const { isDateKey, todayKey } = require('../utils/calendar');
const { emitEvent } = require('../utils/events');
const { fail, pick, route, runsHr, same } = require('../utils/hr/access');
const { readLink } = require('../utils/links');
const { tellDesk, tellEmployees, tellUsers } = require('../utils/notify');
const { FULL_ACCESS_ROLES, MANAGER_ROLES } = require('../utils/roles');
const { canSeeSalaries } = require('../utils/salaryAccess');

const router = express.Router();
router.use(protect);

const TEAM = '/dashboard/training';
const MINE = '/portal?tab=training';
const OPEN = ['planned', 'started'];

const readDay = (value, what) => {
  if (!value) return '';
  if (!isDateKey(value)) throw fail(400, `Choose a date for ${what}.`);
  return value;
};
const readDates = (body) => {
  const dates = Object.fromEntries([['startOn', 'the start'], ['dueOn', 'the end']].filter(([key]) => body[key] !== undefined).map(([key, what]) => [key, readDay(body[key], what)]));
  if (dates.startOn && dates.dueOn && dates.dueOn < dates.startOn) throw fail(400, 'It has to end after it starts.');
  return dates;
};
const readCertificate = (body) => ({ certificateLink: readLink(body.certificateLink), certificateExpiresOn: readDay(body.certificateExpiresOn, 'the certificate') });

// Moves it on, but only from where it was. Of two people who click at the same time, one is told.
async function moveOn(filter, from, set) {
  const training = await Training.findOneAndUpdate({ ...filter, status: { $in: [].concat(from) } }, { $set: set }, { new: true, runValidators: true }).lean();
  if (training) return training;
  throw (await Training.exists(filter)) ? fail(409, 'This has just changed. Refresh and look again.') : fail(404, 'Training not found.');
}

// Their manager, or HR when they have none who can sign in. Nobody answers for themselves, so what HR asks goes further up.
async function tellWhoAnswers(req, employee, what) {
  const manager = employee.manager && !same(employee.manager, req.user) && (await User.exists({ _id: employee.manager, status: 'active' }));
  if (manager) return tellUsers(req.companyOwnerId, [employee.manager], { ...what, link: TEAM });
  if (!runsHr(req.user)) return tellDesk(req.companyOwnerId, 'hr', { ...what, link: TEAM });
  const top = await User.find({ $or: [{ _id: req.companyOwnerId }, { companyOwner: req.companyOwnerId }], role: { $in: FULL_ACCESS_ROLES }, status: 'active', _id: { $ne: req.user._id } }).distinct('_id');
  return tellUsers(req.companyOwnerId, top, { ...what, link: TEAM });
}

// ── For everybody with an employee record ───────────────────────────────────
const mine = express.Router();
router.use('/mine', async (req, _res, next) => {
  try {
    req.me = req.user.employee && (await Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId, status: 'active' }).select('employeeName manager').lean());
    next(req.me ? undefined : fail(403, 'Your login is not linked to an employee record.'));
  } catch (err) { next(err); }
}, mine);
const own = (req, id = req.params.id) => ({ owner: req.companyOwnerId, employee: req.me._id, ...(id && { _id: id }) });

mine.get('/', route((req) => Training.find(own(req)).select('-cost -currency -createdBy').populate('confirmedBy answeredBy', 'name').sort('-createdAt').lean()));

mine.post('/', route(async (req) => {
  if ((await Training.countDocuments({ ...own(req), status: 'asked' })) >= 5) throw fail(409, 'Five of yours are still waiting for an answer.');
  const training = await Training.create({ ...pick(req.body, ['title', 'kind', 'provider', 'why']), link: readLink(req.body.link), ...own(req), status: 'asked', createdBy: req.user._id });
  await tellWhoAnswers(req, req.me, { title: `${req.me.employeeName} asks for training: ${training.title}`, message: training.why });
  return null;
}, 201));

mine.post('/:id/start', route(async (req) => { await moveOn(own(req), 'planned', { status: 'started', startedOn: todayKey() }); return null; }));

mine.post('/:id/finish', route(async (req) => {
  const now = todayKey();
  const before = await Training.findOne(own(req)).select('startedOn').lean();
  const training = await moveOn(own(req), OPEN, { status: 'finished', startedOn: before?.startedOn || now, finishedOn: now, answer: '', ...readCertificate(req.body) });
  await tellWhoAnswers(req, req.me, { title: `${req.me.employeeName} finished: ${training.title}`, message: 'Please confirm it.' });
  return null;
}));

mine.delete('/:id', route(async (req) => {
  if (!(await Training.findOneAndDelete({ ...own(req), status: 'asked' }))) throw fail(409, 'This was answered already.');
  return null;
}));

// ── HR, managers and Accounts ───────────────────────────────────────────────
// Managers see their own team. HR sees everybody, and so does Accounts, for the costs.
router.use(restrictTo('superadmin', ...MANAGER_ROLES));

const manages = (user, employee) => (user.role === 'superadmin' || !same(user.employee, employee)) && (runsHr(user) || same(employee.manager, user));
const shown = (user, { cost, currency, ...training }) => ({ ...training, ...(canSeeSalaries(user) && { cost, currency }) });

router.get('/', route(async (req) => {
  const everybody = runsHr(req.user) || req.user.role === 'accountant';
  const people = await Employee.find({ owner: req.companyOwnerId, ...(!everybody && { manager: req.user._id }) }).select('employeeName department designation manager status').sort('employeeName').lean();
  const rows = await Training.find({ owner: req.companyOwnerId, ...(!everybody && { employee: { $in: people.map((p) => p._id) } }) }).populate('confirmedBy createdBy answeredBy', 'name').sort('-createdAt').lean();
  return {
    trainings: rows.flatMap((t) => {
      const employee = people.find((p) => same(p, t.employee));
      return employee ? [{ ...shown(req.user, t), employee: pick(employee, ['_id', 'employeeName', 'department', 'designation']), manages: manages(req.user, employee) }] : [];
    }),
    people: people.filter((p) => p.status === 'active' && manages(req.user, p)).map((p) => pick(p, ['_id', 'employeeName', 'department'])),
    seesCost: canSeeSalaries(req.user),
  };
}));

const readPlan = (req) => ({
  ...pick(req.body, ['title', 'kind', 'provider', 'note']), ...(req.body.link !== undefined && { link: readLink(req.body.link) }), ...readDates(req.body),
  ...(canSeeSalaries(req.user) && req.body.cost !== undefined && { cost: req.body.cost === '' ? null : req.body.cost, currency: req.body.currency || 'PKR' }),
});

router.post('/', route(async (req) => {
  const ids = [...new Set([].concat(req.body.employees || []).map(String))].filter((id) => /^[a-f\d]{24}$/i.test(id));
  const employees = (await Employee.find({ _id: { $in: ids }, owner: req.companyOwnerId, status: 'active' }).select('employeeName manager').lean());
  if (!employees.length) throw fail(400, 'Choose at least one person.');
  if (!employees.every((e) => manages(req.user, e))) throw fail(403, 'You can only give training to your own team.');
  const plan = readPlan(req);
  const rows = await Training.create(employees.map((e) => ({ ...plan, owner: req.companyOwnerId, employee: e._id, status: 'planned', createdBy: req.user._id })));
  rows.forEach((t) => given(req, t));
  return { given: rows.length };
}, 201));
const given = (req, t) => emitEvent('growth.training.given', { owner: t.owner, actor: req.user._id, employee: t.employee, record: { kind: 'training', id: t._id, label: t.title }, data: { kind: t.kind, provider: t.provider, dueOn: t.dueOn || null } });

const find = async (req) => {
  const training = await Training.findOne({ _id: req.params.id, owner: req.companyOwnerId }).lean();
  const employee = training && (await Employee.findById(training.employee).select('employeeName manager').lean());
  if (!employee || !(manages(req.user, employee))) throw fail(404, 'Training not found.');
  return { _id: training._id, owner: req.companyOwnerId };
};

router.patch('/:id', route(async (req) => {
  await moveOn(await find(req), [...OPEN, 'finished'], readPlan(req));
  return null;
}));

// One simple yes or no to what somebody asked for.
router.post('/:id/answer', route(async (req) => {
  const filter = await find(req);
  const yes = req.body.approve === true;
  const answer = String(req.body.comment || '').trim();
  if (!yes && !answer) throw fail(400, 'Say why not.');
  const training = await moveOn(filter, 'asked', { status: yes ? 'planned' : 'declined', answer, answeredBy: req.user._id, ...(yes && readPlan(req)) });
  await tellEmployees(req.companyOwnerId, training.employee, { title: `${yes ? 'Yes to your training' : 'No to your training'}: ${training.title}`, message: answer, link: MINE });
  return null;
}));

router.post('/:id/confirm', route(async (req) => {
  const training = await moveOn(await find(req), 'finished', { status: 'confirmed', confirmedOn: todayKey(), confirmedBy: req.user._id, ...readCertificate(req.body) });
  await tellEmployees(req.companyOwnerId, training.employee, { title: `Confirmed: ${training.title}`, message: 'Well done. It is in your training list.', link: MINE });
  return null;
}));

router.post('/:id/back', route(async (req) => {
  const filter = await find(req);
  const answer = String(req.body.comment || '').trim();
  if (!answer) throw fail(400, 'Say what is still missing.');
  const training = await moveOn(filter, 'finished', { status: 'started', finishedOn: '', answer });
  await tellEmployees(req.companyOwnerId, training.employee, { title: `Not finished yet: ${training.title}`, message: answer, link: MINE });
  return null;
}));

router.delete('/:id', route(async (req) => {
  if (!(await Training.findOneAndDelete({ ...(await find(req)), status: { $in: OPEN } }))) throw fail(409, 'Only training that is still open can be deleted.');
  return null;
}));

module.exports = router;
