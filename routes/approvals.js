// The requests a manager, HR, Accounts or the Operations Manager has a say in.
const express = require('express');
const Employee = require('../models/Employee');
const { protect, restrictTo } = require('../middleware/auth');
const { MODELS, adoptOldLeave, answering, canDecide, canWithdraw, isWaitingFor, decide } = require('../utils/approvals');
const { accountsWaitingFor } = require('../utils/accounts/waiting');
const { hrWaitingFor } = require('../utils/hr/waiting');
const { developmentWaitingFor } = require('../utils/development/waiting');
const { dataWaitingFor } = require('../utils/data/requests');
const { projectsWaitingFor } = require('../utils/projects/waiting');
const { checkRequest } = require('../utils/ai/suggest');
const { fail, route } = require('../utils/hr/access');
const { STAGE_ROLE } = require('../utils/approvalStages');
const { waitingCount } = require('../utils/day');
const { withBalance } = require('../utils/leave');
const { STAFF_ROLES, hasFullAccess } = require('../utils/roles');

const router = express.Router();
router.use(protect, restrictTo('superadmin', ...STAFF_ROLES));

// Everything the user may look at: their team's requests, and those that pass their own step.
async function scopeFor(req, kind) {
  const filter = { owner: req.companyOwnerId };
  if (hasFullAccess(req.user)) return filter;
  const stage = Object.keys(STAGE_ROLE).find((s) => STAGE_ROLE[s] === req.user.role) || 'none';
  if (kind === 'payroll') return { ...filter, 'steps.stage': stage }; // never for a manager's team, or an admin
  if (req.user.role === 'admin') return filter;
  const team = await Employee.find({ owner: req.companyOwnerId, manager: req.user._id }).distinct('_id');
  return { ...filter, $or: [{ employee: { $in: team } }, { 'steps.stage': stage }] };
}

async function load(req, kind, extra, limit) {
  const query = MODELS[kind].find({ $and: [await scopeFor(req, kind), extra] })
    .populate({ path: 'employee', select: 'employeeName designation department manager', populate: { path: 'manager', select: 'name' } })
    .populate('steps.by', 'name')
    .sort('-createdAt')
    .limit(limit);
  if (kind === 'expense') query.populate('requestedBy', 'name role');
  const found = await query.lean();
  const rows = kind === 'leave' ? await withBalance(req.companyOwnerId, found) : found;
  return rows.map((r) => ({ ...r, kind, canDecide: canDecide(req.user, r, r.employee), canWithdraw: canWithdraw(req.user, kind, r) }));
}

const waitingFor = async (req) => {
  await adoptOldLeave(req.companyOwnerId);
  const staff = await answering(req.companyOwnerId);
  const rows = (await Promise.all(Object.keys(MODELS).map((kind) => load(req, kind, { status: 'pending' }, 1000)))).flat();
  return rows.filter((r) => isWaitingFor(req.user, r, r.employee, staff)).map((r) => ({ ...r, forYou: true }));
};

router.get('/', async (req, res, next) => {
  try {
    const [waiting, hr, accounts, projects, development, data] = await Promise.all([waitingFor(req), hrWaitingFor(req.user, req.companyOwnerId), accountsWaitingFor(req.user, req.companyOwnerId), projectsWaitingFor(req.user, req.companyOwnerId), developmentWaitingFor(req.user, req.companyOwnerId), dataWaitingFor(req.user, req.companyOwnerId)]);
    const ids = new Set(waiting.map((r) => String(r._id)));
    const all = (await Promise.all(Object.keys(MODELS).map((kind) => load(req, kind, {}, 200)))).flat();
    const byDate = (a, b) => b.createdAt - a.createdAt;
    res.json({ success: true, data: { waiting: waiting.sort((a, b) => a.createdAt - b.createdAt), hr, accounts, projects, development, data, others: all.filter((r) => !ids.has(String(r._id))).sort(byDate) } });
  } catch (err) { next(err); }
});

router.get('/count', async (req, res, next) => {
  try {
    res.json({ success: true, data: { waiting: await waitingCount(req.user, req.companyOwnerId) } });
  } catch (err) { next(err); }
});

// The AI compares a request with the company policies, for whoever answers it. It never answers by itself.
router.post('/:kind/:id/check', route(async (req) => {
  const { kind, id } = req.params;
  if (!['leave', 'expense'].includes(kind) || !/^[a-f\d]{24}$/i.test(id)) throw fail(404, 'Request not found.');
  const [request] = await load(req, kind, { _id: id }, 1);
  if (!request?.canDecide) throw fail(404, 'This request is not waiting for you.');
  return checkRequest(req, request);
}));

router.patch('/:kind/:id', async (req, res, next) => {
  try {
    const { decision, comment, answer } = req.body;
    if (decision === 'rejected' && !String(comment || '').trim()) return res.status(400).json({ success: false, message: 'Say why, so they know what to change.' });
    const data = await decide({ kind: req.params.kind, id: req.params.id, owner: req.companyOwnerId, user: req.user, decision, comment: comment || '', answer });
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

module.exports = router;
