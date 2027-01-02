// Anonymous staff surveys: HR asks, employees answer once. How they stay anonymous is in utils/hr/surveys.js.
const express = require('express');
const Employee = require('../models/Employee');
const Survey = require('../models/Survey');
const SurveyTally = require('../models/SurveyTally');
const SurveyTurnout = require('../models/SurveyTurnout');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { isDateKey, todayKey } = require('../utils/calendar');
const { emitEvent } = require('../utils/events');
const { fail, hrOnly, pick, route, same } = require('../utils/hr/access');
const { MIN, READY, answer, emptyTally, isOpen, peopleFor, resultsOf } = require('../utils/hr/surveys');

const router = express.Router();
router.use(protect);
// From here on nothing this request sets off knows who it is from. The system log leaves it out too (utils/logs/requests.js).
const ANSWERS = '/:id/answers';
router.post(ANSWERS, (req, _res, next) => { delete req.context.user; next(); });

// ── For everybody who was asked ─────────────────────────────────────────────
const me = async (req) => {
  const employee = req.user.employee && (await Employee.exists({ _id: req.user.employee, owner: req.companyOwnerId, status: 'active' }));
  if (!employee) throw fail(403, 'Your login is not linked to an employee record.');
  return employee._id;
};

router.get('/mine', route(async (req) => {
  const employee = await me(req);
  const turnouts = await SurveyTurnout.find({ owner: req.companyOwnerId, people: employee }).select('survey waiting').lean();
  const surveys = await Survey.find({ _id: { $in: turnouts.map((t) => t.survey) }, status: 'open', closesOn: { $gte: todayKey() } }).select('title note questions closesOn').sort('closesOn').lean();
  return surveys.map((s) => ({ ...s, answered: !turnouts.find((t) => same(t.survey, s)).waiting.some((id) => same(id, employee)) }));
}));

router.post(ANSWERS, route(async (req) => {
  const employee = await me(req);
  const survey = await Survey.findOne({ _id: req.params.id, owner: req.companyOwnerId, status: { $ne: 'draft' } }).lean();
  if (!survey) throw fail(404, 'Survey not found.');
  if (!isOpen(survey)) throw fail(409, 'This survey is closed.');
  await answer(survey, employee, req.body.answers);
  return null;
}));

// ── HR ──────────────────────────────────────────────────────────────────────
router.use(hrOnly);

const withState = (survey, answered) => ({ ...survey, state: survey.status === 'draft' ? 'draft' : isOpen(survey) ? 'open' : 'closed', answered });

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const [surveys, tallies, departments] = await Promise.all([
    Survey.find({ owner }).populate('createdBy', 'name').sort('-createdAt').lean(),
    SurveyTally.find({ owner }).select('survey answers').lean(),
    Employee.distinct('department', { owner, status: 'active' }),
  ]);
  return { surveys: surveys.map((s) => withState(s, tallies.find((t) => same(t.survey, s))?.answers || 0)), ready: READY, departments: departments.filter(Boolean).sort(), min: MIN };
}));

const find = async (req, ...status) => {
  const survey = await Survey.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!survey) throw fail(404, 'Survey not found.');
  if (status.length && !status.includes(survey.status)) throw fail(409, 'This survey has just changed. Refresh and look again.');
  return survey;
};
const readDay = (value) => {
  if (!isDateKey(value) || value < todayKey()) throw fail(400, 'Choose a last day from today on.');
  return value;
};
const read = (body) => {
  const data = pick(body, ['title', 'note']);
  if (body.closesOn !== undefined) data.closesOn = readDay(body.closesOn);
  if (body.departments !== undefined) data.departments = [...new Set([].concat(body.departments || []).map((d) => String(d).trim()).filter(Boolean))];
  if (body.questions !== undefined) {
    data.questions = [].concat(body.questions || []).map((q) => ({ kind: q?.kind, text: q?.text, options: q?.kind === 'choice' ? [].concat(q.options || []).map((o) => String(o).trim()).filter(Boolean) : [] }));
    if (!data.questions.length || data.questions.length > 15) throw fail(400, 'Ask between 1 and 15 questions.');
    if (data.questions.some((q) => q.kind === 'choice' && (q.options.length < 2 || q.options.length > 10 || new Set(q.options).size < q.options.length))) throw fail(400, 'A choice needs 2 to 10 different answers.');
  }
  return data;
};

router.post('/', route((req) => Survey.create({ questions: [], ...read(req.body), owner: req.companyOwnerId, status: 'draft', createdBy: req.user._id }), 201));
router.patch('/:id', route(async (req) => {
  const survey = await find(req, 'draft');
  await survey.set(read(req.body)).save();
  return survey;
}));
router.delete('/:id', route(async (req) => {
  await (await find(req, 'draft')).deleteOne();
  return null;
}));

// From here on the questions are fixed, and so is who is asked.
router.post('/:id/open', route(async (req) => {
  const survey = await find(req, 'draft');
  readDay(survey.closesOn);
  if (!survey.questions.length) throw fail(400, 'Add a question first.');
  const people = await peopleFor(survey);
  if (people.length < MIN) throw fail(400, `Only ${people.length} ${people.length === 1 ? 'person' : 'people'} could answer. With fewer than ${MIN} it would not be anonymous, so ask more departments.`);
  const key = { survey: survey._id, owner: survey.owner };
  await SurveyTurnout.updateOne({ survey: survey._id }, { $setOnInsert: { ...key, people, waiting: people } }, { upsert: true });
  await SurveyTally.updateOne({ survey: survey._id }, { $setOnInsert: { ...key, ...emptyTally(survey) } }, { upsert: true });
  const opened = await Survey.findOneAndUpdate({ _id: survey._id, status: 'draft' }, { $set: { status: 'open', openedOn: todayKey(), invited: people.length } }, { new: true }).lean();
  if (!opened) throw fail(409, 'This survey is open already.');
  const audience = await User.find({ companyOwner: survey.owner, employee: { $in: people }, status: 'active' }).distinct('_id');
  emitEvent('growth.survey.opened', { owner: survey.owner, actor: null, people: { audience }, record: { kind: 'survey', id: survey._id, label: survey.title }, data: { closesOn: survey.closesOn } });
  return opened;
}));

// Only while it runs. A closed survey never opens again, or somebody could compare the results before and after one more answer.
const whileOpen = async (req, set) => {
  await find(req);
  const survey = await Survey.findOneAndUpdate({ _id: req.params.id, owner: req.companyOwnerId, status: 'open', closesOn: { $gte: todayKey() } }, { $set: set }, { new: true }).lean();
  if (!survey) throw fail(409, 'This survey is not open.');
  return survey;
};
router.post('/:id/last-day', route((req) => whileOpen(req, { closesOn: readDay(req.body.closesOn) })));
router.post('/:id/close', route((req) => whileOpen(req, { status: 'closed', closesOn: todayKey() })));

router.get('/:id/results', route(async (req) => resultsOf((await find(req, 'open', 'closed')).toObject())));

module.exports = router;
