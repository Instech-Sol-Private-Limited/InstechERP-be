// Anonymous staff surveys. The rules that keep them anonymous are all here:
// - Who was asked and who answered is kept apart from the answers, and the answers only as totals (models/SurveyTally.js).
// - Nothing about an answer is in the activity log (SEALED in utils/records/activity.js) or in the system log (SEALED in utils/logs/requests.js).
// - Results are only shown after the survey has closed, so nobody can watch them change, and only from MIN answers on.
// - There are no results by department. A survey for some departments needs at least MIN people in them.
const Employee = require('../../models/Employee');
const Survey = require('../../models/Survey');
const SurveyTally = require('../../models/SurveyTally');
const SurveyTurnout = require('../../models/SurveyTurnout');
const User = require('../../models/User');
const { todayKey } = require('../calendar');
const { fail } = require('./access');
const { audienceOf } = require('./policies');

const MIN = 5;
const isOpen = (survey) => survey.status === 'open' && survey.closesOn >= todayKey();
const isClosed = (survey) => survey.status !== 'draft' && !isOpen(survey);

const scale = (text) => ({ kind: 'scale', text });
const RECOMMEND = { kind: 'recommend', text: 'How likely are you to recommend our company as a place to work?' };
const CHANGE = { kind: 'text', text: 'What is the one thing we should change first?' };
const READY = [
  { key: 'pulse', title: 'Monthly pulse', about: 'Five short questions about how work is going. Ask the same ones every month to see what changes', days: 7, questions: [scale('I know what is expected of me at work.'), scale('I can finish my work in my normal working hours.'), scale('I get the help I need to do my work well.'), RECOMMEND, CHANGE] },
  { key: 'workplace', title: 'Tools and workplace', about: 'Equipment, quiet and working hours, once or twice a year', days: 10, questions: [scale('My computer and tools let me work well.'), scale('I can concentrate where I work.'), scale('My working hours fit my life.'), { kind: 'choice', text: 'What would help you most?', options: ['Better equipment', 'A quieter place', 'More flexible hours', 'Clearer planning', 'Nothing right now'] }, CHANGE] },
  { key: 'recommend', title: 'Would you recommend us?', about: 'Two questions, answered in a minute', days: 7, questions: [RECOMMEND, { kind: 'text', text: 'What is the main reason for your answer?' }] },
];

// Employees who can sign in, in the order of their ids.
async function peopleFor(survey) {
  const [employees, logins] = await Promise.all([
    Employee.find({ owner: survey.owner, status: 'active' }).select('department').sort('_id').lean(),
    User.find({ companyOwner: survey.owner, status: 'active', employee: { $ne: null } }).distinct('employee'),
  ]);
  const signsIn = new Set(logins.map(String));
  return audienceOf(survey, employees).filter((e) => signsIn.has(String(e._id))).map((e) => e._id);
}

const RANGE = { scale: () => [1, 5], recommend: () => [0, 10], choice: (q) => [0, q.options.length - 1] };

// Every possible answer is there from the start with a zero, or the order in which they appear would tell who was first.
function emptyTally(survey) {
  const counts = {};
  const texts = {};
  for (const q of survey.questions) {
    if (q.kind === 'text') { texts[q._id] = []; continue; }
    const [from, to] = RANGE[q.kind](q);
    counts[q._id] = Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [from + i, 0]));
  }
  return { answers: 0, counts, texts };
}

// { question: answer } → [[question, answer]], without the empty ones. An error never repeats what was typed.
function readAnswers(survey, given) {
  const answers = [];
  for (const q of survey.questions) {
    const value = given?.[q._id];
    if (value === undefined || value === null || value === '') continue;
    if (q.kind === 'text') {
      if (typeof value !== 'string' || value.length > 1000) throw fail(400, 'A text can have 1000 letters.');
      if (value.trim()) answers.push([q, value.trim()]);
      continue;
    }
    const [from, to] = RANGE[q.kind](q);
    if (!Number.isInteger(value) || value < from || value > to) throw fail(400, 'Choose one of the answers.');
    answers.push([q, value]);
  }
  if (!answers.length) throw fail(400, 'Answer at least one question.');
  return answers;
}

async function answer(survey, employee, given) {
  const answers = readAnswers(survey, given);
  const ofSurvey = { survey: survey._id };
  const first = await SurveyTurnout.updateOne({ ...ofSurvey, waiting: employee }, { $pull: { waiting: employee } });
  if (!first.modifiedCount) throw (await SurveyTurnout.exists({ ...ofSurvey, people: employee })) ? fail(409, 'You have answered this survey already.') : fail(404, 'Survey not found.');
  const inc = { answers: 1 };
  const push = {};
  for (const [q, value] of answers) {
    if (q.kind === 'text') push[`texts.${q._id}`] = { $each: [value], $sort: 1 };
    else inc[`counts.${q._id}.${value}`] = 1;
  }
  try {
    await SurveyTally.updateOne(ofSurvey, { $inc: inc, ...(Object.keys(push).length && { $push: push }) });
  } catch {
    await SurveyTurnout.updateOne(ofSurvey, { $push: { waiting: { $each: [employee], $sort: 1 } } });
    throw fail(503, 'Your answers could not be saved. Please try again.');
  }
}

const mix = (list) => {
  const mixed = [...list];
  for (let i = mixed.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
  return mixed;
};
const round = (n) => Math.round(n * 10) / 10;

function resultOf(q, tally) {
  if (q.kind === 'text') return { texts: mix(tally.texts?.[q._id] || []) };
  const counts = Object.entries(tally.counts?.[q._id] || {}).map(([value, n]) => [Number(value), n]);
  const given = counts.reduce((n, [, c]) => n + c, 0);
  if (given < MIN) return { few: true };
  if (q.kind === 'choice') return { given, options: q.options.map((label, i) => ({ label, count: counts.find(([value]) => value === i)?.[1] || 0 })) };
  if (q.kind === 'scale') return { given, score: round(counts.reduce((n, [value, c]) => n + value * c, 0) / given) };
  const share = (from, to) => Math.round((counts.filter(([value]) => value >= from && value <= to).reduce((n, [, c]) => n + c, 0) / given) * 100);
  const [yes, no] = [share(9, 10), share(0, 6)];
  return { given, score: yes - no, yes, no };
}

const askedOf = (survey) => JSON.stringify([survey.questions.map((q) => [q.kind, q.text.trim().toLowerCase(), q.options]), [...survey.departments].sort()]);

// The results of a closed survey, next to the last one with the same questions for the same people.
async function resultsOf(survey) {
  const tally = await SurveyTally.findOne({ survey: survey._id }).lean();
  if (!isClosed(survey)) return { state: 'open' };
  if (tally.answers < MIN) return { state: 'few' };
  const earlier = (await Survey.find({ owner: survey.owner, status: { $ne: 'draft' }, openedOn: { $ne: '' }, createdAt: { $lt: survey.createdAt } }).sort('-closesOn -createdAt').lean()).filter((s) => isClosed(s) && askedOf(s) === askedOf(survey));
  let last = null;
  for (const s of earlier) {
    const before = await SurveyTally.findOne({ survey: s._id, answers: { $gte: MIN } }).lean(); // eslint-disable-line no-await-in-loop
    if (before) { last = { survey: s, tally: before }; break; }
  }
  return {
    state: 'ready',
    last: last && { title: last.survey.title, closesOn: last.survey.closesOn },
    questions: survey.questions.map((q, i) => {
      const result = resultOf(q, tally);
      const before = last && resultOf(last.survey.questions[i], last.tally).score;
      return { _id: q._id, kind: q.kind, text: q.text, ...result, ...(result.score !== undefined && before !== undefined && before !== null && { change: round(result.score - before) }) };
    }),
  };
}

module.exports = { MIN, READY, answer, emptyTally, isClosed, isOpen, peopleFor, resultsOf };
