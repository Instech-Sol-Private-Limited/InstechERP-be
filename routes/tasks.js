// Tasks and questions that automations hand to people.
const express = require('express');
const Employee = require('../models/Employee');
const Task = require('../models/Task');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { linkFor } = require('../automation/links');
const { taskClosed } = require('../automation/engine');
const { hasFullAccess } = require('../utils/roles');
const { isDateKey, todayKey } = require('../utils/calendar');
const { fail, route, same } = require('../utils/hr/access');
const { tellUsers } = require('../utils/notify');
const { noPasswords } = require('../utils/projects/access');

const router = express.Router();
router.use(protect);

const isMine = (req, task) => task.assignees.some((a) => String(a._id || a) === String(req.user._id));
const isAboutMe = (req, task) => !!task.employee && String(task.employee) === String(req.user.employee);
// The Super Admin and the Operations Manager can answer for anybody, so nothing gets stuck.
const canClose = (req, task) => (isMine(req, task) || hasFullAccess(req.user)) && !(task.kind === 'approval' && isAboutMe(req, task) && req.user.role !== 'superadmin');

router.get('/', async (req, res, next) => {
  try {
    const all = req.query.view === 'all' && hasFullAccess(req.user);
    const filter = { owner: req.companyOwnerId, ...(!all && { assignees: req.user._id }) };
    const closed = req.query.status === 'closed';
    filter.status = closed ? { $ne: 'open' } : 'open';
    const rows = await Task.find(filter).populate('assignees', 'name').populate('closedBy from', 'name').sort(closed ? '-closedAt' : 'createdAt').limit(closed ? 100 : 500).lean();
    // Nearest date first, those without a date last.
    if (!closed) rows.sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    const today = todayKey();
    res.json({ success: true, data: rows.map(({ links, run, employee, ...t }) => ({ ...t, link: linkFor(req.user, links), overdue: t.status === 'open' && !!t.dueDate && t.dueDate < today, canClose: t.status === 'open' && canClose(req, { ...t, employee }) })) });
  } catch (err) { next(err); }
});

router.get('/count', async (req, res, next) => {
  try {
    res.json({ success: true, data: { open: await Task.countDocuments({ owner: req.companyOwnerId, assignees: req.user._id, status: 'open' }) } });
  } catch (err) { next(err); }
});

// Who somebody can hand a to-do: themselves, and the logins of their own team. Full access reaches everybody.
async function peopleFor(req) {
  const owner = req.companyOwnerId;
  const own = { _id: req.user._id, name: req.user.name };
  const team = hasFullAccess(req.user)
    ? { $or: [{ _id: owner }, { companyOwner: owner }] }
    : { companyOwner: owner, employee: { $in: await Employee.find({ owner, manager: req.user._id, status: 'active' }).distinct('_id') } };
  const others = await User.find({ ...team, status: 'active', _id: { $ne: req.user._id } }).select('name').sort('name').lean();
  return [own, ...others];
}
router.get('/people', route(peopleFor));

router.post('/', route(async (req) => {
  const title = String(req.body.title || '').trim();
  const details = String(req.body.details || '').trim();
  const dueDate = req.body.dueDate || '';
  if (!title || title.length > 200) throw fail(400, 'Write what has to be done, in at most 200 characters.');
  if (details.length > 2000) throw fail(400, 'The details cannot be longer than 2000 characters.');
  if (dueDate && (!isDateKey(dueDate) || dueDate < todayKey())) throw fail(400, 'Choose a date from today on.');
  noPasswords(title, details);
  const person = (await peopleFor(req)).find((p) => same(p, req.body.person || req.user));
  if (!person) throw fail(400, 'Choose yourself or somebody in your team.');
  const task = await Task.create({ owner: req.companyOwnerId, title, details, assignees: [person._id], dueDate, from: req.user._id });
  if (!same(person, req.user)) await tellUsers(req.companyOwnerId, [person._id], { title: `New task from ${req.user.name}: ${title}`, message: details, link: '/tasks' });
  return { _id: task._id };
}, 201));

const ANSWERS = { task: ['done'], approval: ['approved', 'rejected'] };

router.patch('/:id', async (req, res, next) => {
  try {
    const { status } = req.body;
    const comment = String(req.body.comment || '').trim();
    const task = await Task.findOne({ _id: req.params.id, owner: req.companyOwnerId }).lean();
    if (!task || !(isMine(req, task) || hasFullAccess(req.user))) return res.status(404).json({ success: false, message: 'Task not found.' });
    if (!canClose(req, task)) return res.status(403).json({ success: false, message: 'You cannot answer a question about yourself.' });
    if (!ANSWERS[task.kind].includes(status)) return res.status(400).json({ success: false, message: 'Choose an answer.' });
    if (comment.length > 500) return res.status(400).json({ success: false, message: 'The comment cannot be longer than 500 characters.' });
    if (status === 'rejected' && !comment) return res.status(400).json({ success: false, message: 'Say why, so they know what to change.' });
    const closed = await Task.findOneAndUpdate({ _id: task._id, status: 'open' }, { $set: { status, comment, closedBy: req.user._id, closedAt: new Date() } }, { new: true }).lean();
    if (!closed) return res.status(409).json({ success: false, message: 'Someone else has already finished this. Refresh and look again.' });
    res.json({ success: true, data: { _id: closed._id, status: closed.status } });
    if (closed.from && !same(closed.from, req.user)) tellUsers(req.companyOwnerId, [closed.from], { title: `Done by ${req.user.name}: ${closed.title}`, message: comment, link: '/tasks' });
    taskClosed(closed, req.user).catch((err) => console.error('Automations, after a task:', err));
  } catch (err) { next(err); }
});

module.exports = router;
