// Changes to what was agreed: the manager asks, Operations decides and sets the price, the client answers.
const express = require('express');
const ChangeRequest = require('../../models/ChangeRequest');
const Project = require('../../models/Project');
const ProjectTask = require('../../models/ProjectTask');
const { protect } = require('../../middleware/auth');
const { fail, finalSay, findProject, noPasswords, pick, projectFilter, projectsOnly, route, seesPrices } = require('../../utils/projects/access');
const { changeEvent } = require('../../utils/projects/events');
const { keyOf, planFor, updateProgress } = require('../../utils/projects/progress');
const { addDays, todayKey } = require('../../utils/calendar');
const { hasFullAccess } = require('../../utils/roles');

const router = express.Router();
router.use(protect, projectsOnly);

router.get('/', route(async (req) => {
  const projects = await Project.find(await projectFilter(req)).distinct('_id');
  const rows = await ChangeRequest.find({ project: { $in: projects } }).populate('project', 'name').populate('createdBy decidedBy answeredBy', 'name').sort('-createdAt').limit(500).lean();
  const prices = seesPrices(req.user);
  return { seesPrices: prices, changes: rows.map(({ price, currency, ...c }) => ({ ...c, ...(prices && { price, currency }), canDecide: c.status === 'waiting' && hasFullAccess(req.user) })) };
}));

const FIELDS = ['title', 'details', 'hours', 'extraDays'];
const read = (req) => {
  const values = pick(req.body, FIELDS);
  if (values.extraDays === '') values.extraDays = 0;
  noPasswords(values.title, values.details);
  return values;
};

const find = async (req) => {
  const change = await ChangeRequest.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!change) throw fail(404, 'Change not found.');
  return { change, project: await findProject(req, change.project) };
};
// Moves it on only if nobody else did so first.
const move = async (change, from, values) => {
  const updated = await ChangeRequest.findOneAndUpdate({ _id: change._id, status: from }, { $set: values }, { new: true, runValidators: true });
  if (!updated) throw fail(409, 'Someone else has just answered this. Refresh and look again.');
  return updated;
};

router.post('/', route(async (req) => {
  const project = await findProject(req, req.body.project);
  const full = await Project.findById(project._id).select('currency').lean();
  const change = await ChangeRequest.create({ ...read(req), currency: full.currency, owner: req.companyOwnerId, project: project._id, createdBy: req.user._id });
  changeEvent('waiting', change, project, req.user);
  return { _id: change._id };
}, 201));

// A change that was turned down, or not answered yet, can be written again.
router.patch('/:id', route(async (req) => {
  const { change, project } = await find(req);
  if (!['waiting', 'rejected'].includes(change.status)) throw fail(409, 'This change is already approved. Add a new one instead.');
  const again = change.status === 'rejected';
  change.set({ ...read(req), status: 'waiting', ...(again && { decidedBy: null, decidedAt: null }) });
  await change.save();
  if (again) changeEvent('waiting', change, project, req.user);
  return null;
}));

router.post('/:id/decide', finalSay, route(async (req) => {
  const { change, project } = await find(req);
  const approve = req.body.approve === true;
  const comment = String(req.body.comment || '').trim();
  if (!approve && !comment) throw fail(400, 'Say why, so they know what to change.');
  const price = req.body.price === '' || req.body.price === undefined || req.body.price === null ? null : Number(req.body.price);
  if (approve && (price === null || !Number.isFinite(price) || price < 0)) throw fail(400, 'Enter the price for the client. Use 0 if it is free.');
  const updated = await move(change, 'waiting', { status: approve ? 'approved' : 'rejected', comment, ...(approve && { price }), decidedBy: req.user._id, decidedAt: new Date() });
  changeEvent(approve ? 'approved' : 'rejected', updated, project, req.user);
  return null;
}));

// What the client said. A yes adds it to the scope, moves the dates and makes a task for it.
router.post('/:id/answer', route(async (req) => {
  const { change, project } = await find(req);
  const accepted = req.body.accepted === true;
  const updated = await move(change, 'approved', { status: accepted ? 'accepted' : 'declined', answeredBy: req.user._id, answeredAt: new Date() });
  if (accepted) {
    const plan = await planFor(req.companyOwnerId, project._id);
    plan.brief.included.push(updated.title);
    const deadline = keyOf(project.deadline);
    if (updated.extraDays) {
      const today = todayKey();
      // Only what is still ahead moves. A milestone that is already late stays late.
      plan.milestones.filter((m) => !m.doneOn && m.due >= today).forEach((m) => m.set({ due: addDays(m.due, updated.extraDays), planned: addDays(m.planned, updated.extraDays) }));
      if (deadline) {
        const to = addDays(deadline, updated.extraDays);
        await Project.updateOne({ _id: project._id }, { deadline: new Date(to) });
        plan.timeline.push({ day: today, by: req.user._id, reason: 'scope', what: 'deadline', text: updated.title, from: deadline, to });
      }
    }
    await plan.save();
    await ProjectTask.create({ owner: req.companyOwnerId, project: project._id, title: updated.title, details: updated.details, kind: 'change', estimateHours: updated.hours || null, createdBy: req.user._id });
    await updateProgress(project._id);
  }
  changeEvent(updated.status, updated, project, req.user);
  return null;
}));

router.delete('/:id', route(async (req) => {
  const { change } = await find(req);
  if (!['waiting', 'rejected'].includes(change.status)) throw fail(409, 'A change that was approved stays on record.');
  await change.deleteOne();
  return null;
}));

module.exports = router;
