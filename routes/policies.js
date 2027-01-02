// Company policies: HR writes them, the Operations Manager approves them, employees confirm them.
const express = require('express');
const Employee = require('../models/Employee');
const Policy = require('../models/Policy');
const PolicyAcknowledgement = require('../models/PolicyAcknowledgement');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { fail, finalSay, hrOnly, pick, route } = require('../utils/hr/access');
const { audienceOf, confirmBy, isFor } = require('../utils/hr/policies');
const { changedSince, checkFacts, factsFor, saveAnswers, write } = require('../utils/hr/policyFacts');
const { TEMPLATES } = require('../utils/hr/policyTemplates');
const { addMonths, todayKey } = require('../utils/calendar');
const { emitEvent } = require('../utils/events');
const { hasFullAccess } = require('../utils/roles');

const { CONTENT_FIELDS } = Policy;
const router = express.Router();
router.use(protect);

const recordOf = (policy, content) => ({ kind: 'policy', id: policy._id, label: content.title });

// ── For everyone with an employee record ────────────────────────────────────
const me = async (req) => {
  const employee = req.user.employee && (await Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId, status: 'active' }).select('employeeName department dateOfJoining').lean());
  if (!employee) throw fail(403, 'Your login is not linked to an employee record.');
  return employee;
};

router.get('/mine', route(async (req) => {
  const employee = await me(req);
  const policies = await Policy.find({ owner: req.companyOwnerId, archived: false, current: { $ne: null } }).select('current').lean();
  const confirmed = await PolicyAcknowledgement.find({ employee: employee._id }).lean();
  return policies
    .filter((p) => isFor(p.current, employee))
    .map(({ _id, current }) => {
      const mine = confirmed.find((c) => String(c.policy) === String(_id) && c.version === current.version);
      const { title, category, summary, body, version, publishedAt, changeNote, mustConfirm } = current;
      return { _id, title, category, summary, body, version, publishedAt, changeNote, mustConfirm, confirmedAt: mine?.createdAt || null, confirmBy: mustConfirm ? confirmBy(current, employee) : null };
    })
    .sort((a, b) => (!!a.confirmedAt - !!b.confirmedAt) || a.title.localeCompare(b.title));
}));

router.post('/:id/confirm', route(async (req) => {
  const employee = await me(req);
  const policy = await Policy.findOne({ _id: req.params.id, owner: req.companyOwnerId, archived: false }).select('current').lean();
  if (!policy?.current || !isFor(policy.current, employee)) throw fail(404, 'Policy not found.');
  if (Number(req.body.version) !== policy.current.version) throw fail(409, 'This policy has changed. Read the new version first.');
  const key = { policy: policy._id, version: policy.current.version, employee: employee._id };
  if (await PolicyAcknowledgement.exists(key)) return null;
  await PolicyAcknowledgement.create({ ...key, owner: req.companyOwnerId });
  emitEvent('hr.policy.acknowledged', { owner: req.companyOwnerId, actor: req.user._id, employee: employee._id, record: recordOf(policy, policy.current), data: { category: policy.current.category } });
  return null;
}));

// ── HR ──────────────────────────────────────────────────────────────────────
router.use(hrOnly);

const find = async (req) => {
  const policy = await Policy.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!policy) throw fail(404, 'Policy not found.');
  return policy;
};

// The draft as people would read it today, and the rules that changed since the policy was published.
const shownOf = (p, facts) => ({ shown: p.draft ? write(p.draft, facts) : null, changed: p.current && !p.archived ? changedSince(p.current.facts, facts) : [] });

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const [facts, policies, employees, confirmed] = await Promise.all([
    factsFor(owner),
    Policy.find({ owner }).select('-history.body -history.source -history.facts').populate('draftBy current.publishedBy', 'name').sort('-updatedAt').lean(),
    Employee.find({ owner, status: 'active' }).select('department').lean(),
    PolicyAcknowledgement.find({ owner }).select('policy version employee').lean(),
  ]);
  const today = todayKey();
  return policies.map((p) => {
    const audience = p.current ? audienceOf(p.current, employees) : [];
    const ids = new Set(audience.map((e) => String(e._id)));
    const count = p.current ? confirmed.filter((c) => String(c.policy) === String(p._id) && c.version === p.current.version && ids.has(String(c.employee))).length : 0;
    return { ...p, ...shownOf(p, facts), audience: audience.length, confirmed: count, reviewDue: !p.archived && !!p.nextReview && p.nextReview <= today };
  });
}));

router.get('/templates', route(async () => TEMPLATES));

// The company rules that the policies are filled in with.
router.get('/rules', route((req) => factsFor(req.companyOwnerId)));
router.put('/rules', route((req) => saveAnswers(req.companyOwnerId, req.user, req.body)));

// Who has confirmed the current version, and who has not.
router.get('/:id/confirmations', route(async (req) => {
  const policy = await find(req);
  if (!policy.current) throw fail(409, 'This policy has not been published yet.');
  const employees = audienceOf(policy.current, await Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName designation department dateOfJoining').sort('employeeName').lean());
  const [confirmed, logins] = await Promise.all([
    PolicyAcknowledgement.find({ policy: policy._id, version: policy.current.version }).lean(),
    User.find({ employee: { $in: employees.map((e) => e._id) }, status: 'active' }).distinct('employee'),
  ]);
  const canSignIn = new Set(logins.map(String));
  return employees.map((e) => ({
    _id: e._id, employeeName: e.employeeName, designation: e.designation, department: e.department,
    confirmedAt: confirmed.find((c) => String(c.employee) === String(e._id))?.createdAt || null,
    confirmBy: confirmBy(policy.current, e),
    hasLogin: canSignIn.has(String(e._id)),
  }));
}));

const readContent = (body) => {
  const data = pick(body, CONTENT_FIELDS);
  checkFacts({ title: data.title || '', summary: data.summary || '', body: data.body || '' });
  if (data.departments) data.departments = [...new Set([].concat(data.departments).map((d) => String(d).trim()).filter(Boolean))];
  return data;
};

router.post('/', route(async (req) => Policy.create({ owner: req.companyOwnerId, draft: readContent(req.body), draftStatus: 'draft', draftBy: req.user._id }), 201));

// What the next version starts from: the draft, or the published text with its {{rules}} instead of their values.
function baseOf(policy) {
  if (policy.draft) return policy.draft.toObject();
  const current = policy.current?.toObject();
  return { ...pick(current, CONTENT_FIELDS.filter((k) => k !== 'changeNote')), ...current?.source };
}

// Changes go into the draft. What employees read stays the same until the draft is approved.
router.patch('/:id', route(async (req) => {
  const policy = await find(req);
  if (policy.archived) throw fail(409, 'Bring this policy back before changing it.');
  policy.set({ draft: { ...baseOf(policy), ...readContent(req.body) }, draftStatus: 'draft', draftBy: req.user._id });
  await policy.save();
  return policy;
}));

// Publishing puts today's rules in the text, so what people confirmed never changes by itself.
async function readyText(req, draft) {
  checkFacts(draft);
  const { facts, ...text } = write(draft, await factsFor(req.companyOwnerId));
  const open = `${text.title}\n${text.summary}\n${text.body}`.match(/\[[^\]\n]+\]/g);
  if (open) throw fail(400, `Fill in what is in square brackets first: ${[...new Set(open)].slice(0, 3).join(', ')}${open.length > 3 ? ' and more' : ''}`);
  return { ...text, facts: facts.map(({ key, label, value }) => ({ key, label, value })) };
}

async function publish(req, policy) {
  const version = (policy.current?.version || 0) + 1;
  const draft = pick(policy.draft.toObject(), CONTENT_FIELDS);
  const next = { ...draft, ...(await readyText(req, draft)), source: pick(draft, ['title', 'summary', 'body']), version, publishedAt: new Date(), publishedBy: req.user._id };
  const updated = await Policy.findOneAndUpdate(
    { _id: policy._id, draftStatus: policy.draftStatus, updatedAt: policy.updatedAt },
    {
      $set: { current: next, draft: null, draftStatus: 'none', sentBack: '', nextReview: addMonths(todayKey(), next.reviewEveryMonths) },
      ...(policy.current && { $push: { history: { $each: [policy.current.toObject()], $position: 0 } } }),
    },
    { new: true },
  );
  if (!updated) throw fail(409, 'This policy has just changed. Refresh and look again.');
  const readers = audienceOf(updated.current, await Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('department').lean());
  const audience = await User.find({ employee: { $in: readers.map((e) => e._id) }, status: 'active' }).distinct('_id');
  emitEvent('hr.policy.published', { owner: req.companyOwnerId, actor: req.user._id, employee: null, people: { audience }, record: recordOf(updated, updated.current), data: { category: next.category, version } });
  return updated;
}

// Someone with the final say publishes straight away; HR sends it to them.
router.post('/:id/send', route(async (req) => {
  const policy = await find(req);
  if (policy.archived || policy.draftStatus !== 'draft' || !policy.draft) throw fail(409, 'There is no draft to send.');
  if (!policy.draft.body) throw fail(400, 'Write the policy before sending it.');
  await readyText(req, policy.draft.toObject());
  if (policy.current && !policy.draft.changeNote) throw fail(400, 'Say what changed, so people know what to look for.');
  if (hasFullAccess(req.user)) return publish(req, policy);
  policy.set({ draftStatus: 'waiting', sentBack: '', draftBy: policy.draftBy || req.user._id });
  await policy.save();
  emitEvent('hr.policy.sent_for_approval', { owner: req.companyOwnerId, actor: req.user._id, employee: null, record: recordOf(policy, policy.draft), data: { category: policy.draft.category } });
  return policy;
}));

router.post('/:id/answer', finalSay, route(async (req) => {
  const policy = await find(req);
  if (policy.draftStatus !== 'waiting') throw fail(409, 'This policy is not waiting for approval.');
  if (req.body.approve === true) return publish(req, policy);
  const comment = String(req.body.comment || '').trim();
  if (!comment) throw fail(400, 'Say what should change.');
  policy.set({ draftStatus: 'draft', sentBack: comment.slice(0, 500) });
  await policy.save();
  emitEvent('hr.policy.returned', { owner: req.companyOwnerId, actor: req.user._id, employee: null, people: { writer: policy.draftBy }, record: recordOf(policy, policy.draft), data: { category: policy.draft.category } });
  return policy;
}));

// Some of the company's rules changed: the same text with today's figures, as a draft.
router.post('/:id/refresh', route(async (req) => {
  const policy = await find(req);
  if (!policy.current || policy.archived || policy.draft) throw fail(409, 'This policy has a draft already.');
  const changed = changedSince(policy.current.facts, await factsFor(req.companyOwnerId));
  if (!changed.length) throw fail(409, 'Nothing has changed since it was published.');
  const line = (text) => text.replace(/\s*\n-?\s*/g, '; ');
  const changeNote = changed.map((c) => `${c.label}: ${line(c.now)}, before ${line(c.was)}`).join('. ').slice(0, 300);
  await policy.set({ draft: { ...baseOf(policy), changeNote }, draftStatus: 'draft', draftBy: req.user._id, sentBack: '' }).save();
  return policy;
}));

// Looked at again and still right: only the date of the next review moves.
router.post('/:id/reviewed', route(async (req) => {
  const policy = await find(req);
  if (!policy.current || policy.archived) throw fail(409, 'Only a published policy can be reviewed.');
  policy.nextReview = addMonths(todayKey(), policy.current.reviewEveryMonths);
  await policy.save();
  return policy;
}));

router.post('/:id/archive', route(async (req) => {
  const policy = await find(req);
  if (!policy.current) throw fail(409, 'Delete the draft instead.');
  policy.archived = req.body.archived !== false;
  await policy.save();
  return policy;
}));

// Drops the draft. A policy that was never published goes with it; a published one stays.
router.delete('/:id/draft', route(async (req) => {
  const policy = await find(req);
  if (!policy.current) await policy.deleteOne();
  else await policy.set({ draft: null, draftStatus: 'none', sentBack: '' }).save();
  return null;
}));

module.exports = router;
