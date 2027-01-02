// AI help with texts, what it learned, its settings, and the analysis of the company for the people with full access.
const express = require('express');
const readJson = require('../utils/security/json');
const AiAnalysis = require('../models/AiAnalysis');
const AiLesson = require('../models/AiLesson');
const AiSetting = require('../models/AiSetting');
const AiUse = require('../models/AiUse');
const Task = require('../models/Task');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { FEATURES, PRICES, modelsOf, monthStart, settingsOf, spentThisMonth } = require('../utils/ai/ask');
const { askAssistant } = require('../utils/ai/assistant');
const { briefOf, makeBrief } = require('../utils/ai/brief');
const { answerQuestion, figuresOf, picture, prepare, startAnalysis } = require('../utils/ai/analysis');
const { fillForm } = require('../utils/ai/forms');
const { readKey } = require('../utils/ai/key');
const { WHY, learnFromEdits, learnFromFeedback } = require('../utils/ai/learning');
const { checkBug, clientUpdate, explainResults, tasksFrom, todosFrom } = require('../utils/ai/suggest');
const { usageOf } = require('../utils/ai/usage');
const { helpWith } = require('../utils/ai/writing');
const { managersOnly } = require('../utils/bd/access');
const { isDateKey, isMonthKey, todayKey } = require('../utils/calendar');
const { area, developmentOnly } = require('../utils/development/access');
const { findDocument } = require('../utils/documents/access');
const { fail, finalSay, pick, route, same } = require('../utils/hr/access');
const { tellUsers } = require('../utils/notify');
const { noPasswords, projectsOnly } = require('../utils/projects/access');
const { hasFullAccess } = require('../utils/roles');
const { isSecure } = require('../utils/requestOrigin');

const router = express.Router();
// A long document is more than the usual 100 kB.
router.use(protect, readJson({ limit: '500kb' }));

const WHYS = Object.entries(WHY).map(([key, { label }]) => ({ key, label }));

router.get('/status', route(async (req) => {
  const ready = !!readKey();
  const settings = ready ? await settingsOf(req.companyOwnerId) : null;
  const allowed = ready && !settings.blocked?.some((id) => same(id, req.user));
  return { ready, ...Object.fromEntries(FEATURES.map((f) => [f, allowed && settings[f] && (f !== 'analysis' || hasFullAccess(req.user))])), salaries: !!settings?.salaries, why: WHYS };
}));

// The text comes from the page the person is working on, so the AI never sees more than they do.
router.post('/help', route(async (req) => {
  const { feature, action, text, original, wish, form, page } = req.body;
  if (!['document', 'email', 'request', 'text'].includes(feature)) throw fail(400, 'Choose what the AI should do.');
  if (feature === 'email' && !isSecure(req)) throw fail(403, 'Email only works when the ERP is opened on its secure https address.');
  if (feature === 'document') {
    const document = await findDocument({ params: { id: req.body.document }, user: req.user, companyOwnerId: req.companyOwnerId }, true);
    if (document.pay && !(await settingsOf(req.companyOwnerId)).salaries) throw fail(403, 'This document has a salary in it, so it is not sent to the AI. The Super Admin can allow that under Admin, AI use and settings.');
  }
  return helpWith({ owner: req.companyOwnerId, user: req.user, feature, action, text, original, wish, form, page });
}));
// A question about the page somebody is on, or about anything they can open themselves.
router.post('/ask', route(askAssistant));
router.post('/fill', route(fillForm));
// Suggestions inside the modules, with the access rules of each module. Requests are checked in routes/approvals.js.
router.post('/todos', route(todosFrom));
router.post('/tasks', projectsOnly, route(tasksFrom));
router.post('/client-update', projectsOnly, route(clientUpdate));
router.post('/bug', developmentOnly, area('bugs', 'view'), route(checkBug));
router.post('/proposals', managersOnly, route(explainResults));
// What matters today, when somebody asks for it. It is made once a day for each person, and again when they want a fresh one.
router.get('/brief', route(async (req) => briefOf(req)));
router.post('/brief', route(makeBrief));

const percent = (value, most) => (Number.isFinite(value) ? Math.min(Math.max(Math.round(value), 0), most) : null);
// What became of an answer. `length` is only sent when the draft was the whole text.
router.post('/uses/:id', route(async (req) => {
  const use = await AiUse.findOne({ _id: req.params.id, user: req.user._id });
  if (!use) throw fail(404, 'This answer is not yours.');
  const { good, why, note, used, kept, length } = req.body;
  if (typeof good === 'boolean') use.set({ good, why: !good && Object.hasOwn(WHY, String(why)) ? why : '' });
  if (used === true) use.set({ used: true, ...(kept !== undefined && { kept: percent(kept, 100) }), ...(length !== undefined && { length: percent(length, 1000) }) });
  await use.save();
  if (typeof good === 'boolean') await learnFromFeedback(use);
  if (length !== undefined) await learnFromEdits(use);
  if (note) {
    noPasswords(note);
    await AiLesson.create({ owner: req.companyOwnerId, user: use.feature === 'analysis' ? null : req.user._id, feature: use.feature, text: note, from: 'told' });
  }
}));

// ─── What it learned ─────────────────────────────────────────────────────────
const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const DRAFTS = ['document', 'email', 'request', 'text'];
// Whether the drafts get better: this month and the one before.
async function results(match) {
  const start = monthStart();
  const before = new Date(start);
  before.setUTCMonth(before.getUTCMonth() - 1);
  const rows = await AiUse.find({ ...match, feature: { $ne: 'analysis' }, createdAt: { $gte: before } }).select('feature good used kept createdAt').lean();
  const measure = (list) => {
    const rated = list.filter((u) => u.good !== null);
    const drafts = list.filter((u) => DRAFTS.includes(u.feature));
    const kept = list.filter((u) => u.kept !== null);
    return { asked: list.length, used: share(drafts.filter((u) => u.used).length, drafts.length), good: share(rated.filter((u) => u.good).length, rated.length), kept: kept.length ? Math.round(kept.reduce((s, u) => s + u.kept, 0) / kept.length) : null };
  };
  return { now: measure(rows.filter((u) => u.createdAt >= start)), before: measure(rows.filter((u) => u.createdAt < start)) };
}

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const full = hasFullAccess(req.user);
  const [mine, company, own] = await Promise.all([
    AiLesson.find({ owner, user: req.user._id }).sort('-createdAt').lean(),
    AiLesson.find({ owner, user: null, ...(!full && { status: 'on', feature: { $ne: 'analysis' } }) }).sort('-createdAt').lean(),
    results({ user: req.user._id }),
  ]);
  return { ready: !!readKey(), full, mine, company, results: own };
}));

const checkFeature = (feature, forAll) => {
  if (!['', 'ask', 'text', 'document', 'email', 'request', ...(forAll ? ['analysis'] : [])].includes(feature)) throw fail(400, 'Choose where it should remember this.');
  return feature;
};
router.post('/lessons', route(async (req) => {
  const forAll = req.body.forAll === true;
  if (forAll && !hasFullAccess(req.user)) throw fail(403, 'Only the Operations Manager or the Super Admin can set this for everybody.');
  noPasswords(req.body.text);
  const lesson = await AiLesson.create({ owner: req.companyOwnerId, user: forAll ? null : req.user._id, feature: checkFeature(req.body.feature || '', forAll), text: req.body.text, from: 'told' });
  return { _id: lesson._id };
}, 201));

async function findLesson(req) {
  const lesson = await AiLesson.findOne({ _id: req.params.id, owner: req.companyOwnerId, user: { $in: [req.user._id, ...(hasFullAccess(req.user) ? [null] : [])] } });
  if (!lesson) throw fail(404, 'This is not there any more, or it is not yours.');
  return lesson;
}
router.patch('/lessons/:id', route(async (req) => {
  const lesson = await findLesson(req);
  if (!['on', 'off'].includes(req.body.status)) throw fail(400, 'Choose on or off.');
  lesson.status = req.body.status;
  await lesson.save();
}));
// One that it found by itself is only switched off, or it would come back by itself.
router.delete('/lessons/:id', route(async (req) => {
  const lesson = await findLesson(req);
  if (lesson.from !== 'told') throw fail(409, 'Switch this one off instead, or the AI would learn it again.');
  await lesson.deleteOne();
}));

// ─── Use, cost and settings, for full access only ────────────────────────────
const SETTINGS = [...FEATURES, 'weekly', 'salaries', 'limitUSD', 'perHour', 'quick', 'deep', 'about'];
router.get('/usage', finalSay, route(async (req) => {
  const owner = req.companyOwnerId;
  const month = req.query.month || todayKey().slice(0, 7);
  if (!isMonthKey(month) || month > todayKey().slice(0, 7)) throw fail(400, 'Choose this month or an earlier one.');
  const [usage, settings, everybody, spent] = await Promise.all([usageOf(owner, month), settingsOf(owner), results({ owner }), spentThisMonth(owner)]);
  return { ready: !!readKey(), ...usage, results: everybody, spent, settings: pick(settings, SETTINGS), standard: modelsOf({}), prices: PRICES };
}));
router.put('/settings', finalSay, route(async (req) => {
  const owner = req.companyOwnerId;
  const settings = (await AiSetting.findOne({ owner })) || new AiSetting({ owner });
  noPasswords(req.body.about);
  settings.set({ ...pick(req.body, SETTINGS), updatedBy: req.user._id });
  await settings.save();
}));
// Switches the AI off or on for one person.
router.put('/people/:id', finalSay, route(async (req) => {
  const owner = req.companyOwnerId;
  const person = await User.findOne({ _id: req.params.id, $or: [{ _id: owner }, { companyOwner: owner }] }).select('_id').lean();
  if (!person) throw fail(404, 'This person is not there any more.');
  const settings = (await AiSetting.findOne({ owner })) || new AiSetting({ owner });
  settings.blocked = [...settings.blocked.filter((id) => !same(id, person)), ...(req.body.allowed === false ? [person._id] : [])];
  settings.updatedBy = req.user._id;
  await settings.save();
}));

// ─── The company, for full access only ───────────────────────────────────────
router.use('/analysis', finalSay);
router.get('/analysis', route(async (req) => {
  const owner = req.companyOwnerId;
  const settings = await settingsOf(owner);
  const [latest, list, staff] = await Promise.all([
    AiAnalysis.findOne({ owner }).sort('-createdAt').select('status error createdAt').lean(),
    AiAnalysis.find({ owner, status: 'ready' }).sort('-createdAt').limit(12).populate({ path: 'suggestions.task', select: 'status assignees dueDate', populate: { path: 'assignees', select: 'name' } }).lean(),
    User.find({ $or: [{ _id: owner }, { companyOwner: owner }], status: 'active' }).select('name role').sort('name').lean(),
  ]);
  const figures = list.length ? figuresOf(await picture(owner)) : [];
  return { ready: !!readKey(), on: settings.analysis, weekly: settings.weekly, today: todayKey(), latest, list, staff, figures };
}));
// Exactly what would be sent, so nobody has to believe it.
router.get('/analysis/figures', route(async (req) => prepare(await picture(req.companyOwnerId)).figures));
router.post('/analysis', route(async (req) => ({ _id: (await startAnalysis(req.companyOwnerId, req.user._id))._id }), 201));
router.post('/analysis/ask', route(async (req) => {
  const question = String(req.body.question || '').trim();
  if (!question || question.length > 500) throw fail(400, 'Ask your question in at most 500 characters.');
  return answerQuestion({ owner: req.companyOwnerId, user: req.user, question });
}));

const findSuggestion = async (req) => {
  const analysis = await AiAnalysis.findOne({ owner: req.companyOwnerId, 'suggestions._id': req.params.id });
  if (!analysis) throw fail(404, 'This suggestion is not there any more.');
  return { analysis, suggestion: analysis.suggestions.id(req.params.id) };
};
router.post('/suggestions/:id', finalSay, route(async (req) => {
  const { answer } = req.body;
  if (!['', 'doing', 'done', 'no'].includes(answer)) throw fail(400, 'Choose an answer.');
  const { analysis, suggestion } = await findSuggestion(req);
  noPasswords(req.body.note);
  suggestion.set({ answer, note: String(req.body.note || '').trim(), answeredAt: answer ? new Date() : null });
  await analysis.save();
}));
// Becomes a normal task on somebody's to-do list. They do not see where it came from.
router.post('/suggestions/:id/task', finalSay, route(async (req) => {
  const { analysis, suggestion } = await findSuggestion(req);
  if (suggestion.task) throw fail(409, 'Somebody already has this as a task.');
  const title = String(req.body.title || '').trim();
  const details = String(req.body.details || '').trim();
  const dueDate = req.body.due || '';
  if (!title || title.length > 200) throw fail(400, 'Write what has to be done, in at most 200 characters.');
  if (details.length > 2000) throw fail(400, 'The details cannot be longer than 2000 characters.');
  if (dueDate && (!isDateKey(dueDate) || dueDate < todayKey())) throw fail(400, 'Choose a date from today on.');
  noPasswords(title, details);
  const person = await User.findOne({ _id: req.body.person, $or: [{ _id: req.companyOwnerId }, { companyOwner: req.companyOwnerId }], status: 'active' }).select('_id').lean();
  if (!person) throw fail(400, 'Choose who should do it.');
  const task = await Task.create({ owner: req.companyOwnerId, title, details, assignees: [person._id], dueDate });
  suggestion.set({ task: task._id, answer: 'doing', answeredAt: new Date() });
  await analysis.save();
  if (!same(person, req.user)) await tellUsers(req.companyOwnerId, [person._id], { title: `New task from ${req.user.name}: ${title}`, message: details, link: '/tasks' });
}, 201));

module.exports = router;
