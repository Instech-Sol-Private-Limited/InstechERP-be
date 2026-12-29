// Code reviews: ask a colleague, get a yes or a list of changes, ask again.
const express = require('express');
const CodeReview = require('../../models/CodeReview');
const ProjectTask = require('../../models/ProjectTask');
const User = require('../../models/User');
const { protect } = require('../../middleware/auth');
const { developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, route, runsProjects, same, slim } = require('../../utils/development/access');
const { reviewEvent } = require('../../utils/development/events');
const { isLate, lastRound, newRound } = require('../../utils/development/reviews');
const { inCompany } = require('../../automation/context');

const router = express.Router();
router.use(protect, developmentOnly);

const isAuthor = (req, review) => same(review.author, req.user._id);
// Whoever was asked, or somebody who runs the project. Nobody approves their own code.
const canAnswer = (req, review) => review.status === 'waiting' && !isAuthor(req, review) && (same(review.reviewer, req.user._id) || (review.onProject && runsProjects(req.user)));

const reviewersOf = (req) => User.find({ ...inCompany(req.companyOwnerId), role: { $in: ['developer', 'project_manager', 'operations_manager', 'superadmin'] }, _id: { $ne: req.user._id } }).select('name role').sort('role name').lean();

router.get('/', route(async (req) => {
  const projects = await myProjects(req);
  const ids = projects.map((p) => p._id);
  const [rows, reviewers, tasks] = await Promise.all([
    CodeReview.find({ owner: req.companyOwnerId, $and: [{ $or: [{ project: { $in: ids } }, { reviewer: req.user._id }, { author: req.user._id }] }, { $or: [{ status: { $in: ['waiting', 'changes'] } }, { closedAt: { $gte: new Date(Date.now() - 60 * 86400000) } }] }] })
      .populate('project', 'name').populate('task', 'title').populate('author reviewer rounds.by', 'name').sort('-updatedAt').lean(),
    reviewersOf(req),
    ProjectTask.find({ project: { $in: ids }, status: { $ne: 'done' }, ...(!runsProjects(req.user) && { assignee: req.user.employee }) }).select('title project link').sort('title').lean(),
  ]);
  return {
    projects: projects.filter((p) => p.status === 'active').map(slim),
    reviewers,
    tasks,
    reviews: rows.filter((r) => r.project).map((r) => {
      const onProject = ids.some((id) => same(id, r.project));
      return { ...r, answerBy: lastRound(r).answerBy, late: isLate(r), mine: isAuthor(req, r), forMe: r.status === 'waiting' && same(r.reviewer, req.user._id), canAnswer: canAnswer(req, { ...r, onProject }), canChange: isAuthor(req, r) || (onProject && runsProjects(req.user)) };
    }),
  };
}));

async function checkReviewer(req, id) {
  if (!(await reviewersOf(req)).some((u) => same(u, id))) throw fail(400, 'Choose who reviews it.');
}

router.post('/', route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  const values = pick(req.body, ['title', 'link', 'about', 'reviewer']);
  noPasswords(values.title, values.about);
  await checkReviewer(req, values.reviewer);
  let task = null;
  if (req.body.task) {
    task = await ProjectTask.findOne({ _id: req.body.task, project: project._id }).select('title assignee').lean();
    if (!task || !(runsProjects(req.user) || same(task.assignee, req.user.employee))) throw fail(404, 'Choose one of your own tasks.');
    if (await CodeReview.exists({ task: task._id, status: { $in: ['waiting', 'changes'] } })) throw fail(409, 'A review for this task is already open.');
  }
  const review = await CodeReview.create({ ...values, title: values.title || task?.title, task: task?._id || null, owner: req.companyOwnerId, project: project._id, author: req.user._id, rounds: [await newRound(req.companyOwnerId)] });
  reviewEvent('requested', review, project, req.user);
  return { _id: review._id };
}, 201));

// The person who was asked can be on another project, so the review itself decides who may open it.
async function findReview(req) {
  const review = await CodeReview.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!review) throw fail(404, 'Code review not found.');
  const project = (await myProjects(req)).find((p) => same(p, review.project));
  review.onProject = !!project;
  if (!project && !same(review.reviewer, req.user._id) && !isAuthor(req, review)) throw fail(404, 'Code review not found.');
  await review.populate('project', 'name projectManagers');
  return review;
}
const mayChange = (req, review) => {
  if (!isAuthor(req, review) && !(review.onProject && runsProjects(req.user))) throw fail(403, 'Only whoever asked for the review can change it.');
  if (!['waiting', 'changes'].includes(review.status)) throw fail(409, 'This review is closed.');
};

router.patch('/:id', route(async (req) => {
  const review = await findReview(req);
  mayChange(req, review);
  const values = pick(req.body, ['title', 'link', 'about', 'reviewer']);
  noPasswords(values.title, values.about);
  const other = values.reviewer && !same(values.reviewer, review.reviewer);
  if (other) {
    if (same(values.reviewer, review.author)) throw fail(400, 'Nobody reviews their own code.');
    await checkReviewer(req, values.reviewer);
    // Somebody new gets their own time to look at it.
    if (review.status === 'waiting') review.rounds.splice(-1, 1, await newRound(req.companyOwnerId));
  }
  review.set(values);
  await review.save();
  if (other && review.status === 'waiting') reviewEvent('requested', review, review.project, req.user);
  return null;
}));

router.post('/:id/answer', route(async (req) => {
  const review = await findReview(req);
  if (review.status !== 'waiting') throw fail(409, 'This review is not waiting for an answer.');
  if (!canAnswer(req, review)) throw fail(403, isAuthor(req, review) ? 'Nobody reviews their own code.' : 'Somebody else was asked to review this.');
  const ok = req.body.ok === true;
  const note = String(req.body.note || '').trim();
  if (!ok && !note) throw fail(400, 'Say what has to change.');
  noPasswords(note);
  Object.assign(lastRound(review), { answeredAt: new Date(), by: req.user._id, ok, note });
  review.set({ status: ok ? 'approved' : 'changes', closedAt: ok ? new Date() : null });
  review.markModified('rounds');
  await review.save();
  reviewEvent(ok ? 'approved' : 'changes', review, review.project, req.user);
  return null;
}));

router.post('/:id/again', route(async (req) => {
  const review = await findReview(req);
  mayChange(req, review);
  if (review.status !== 'changes') throw fail(409, 'This review is still waiting for an answer.');
  review.rounds.push(await newRound(req.companyOwnerId));
  review.status = 'waiting';
  await review.save();
  reviewEvent('requested', review, review.project, req.user);
  return null;
}));

router.post('/:id/cancel', route(async (req) => {
  const review = await findReview(req);
  mayChange(req, review);
  review.set({ status: 'cancelled', closedAt: new Date() });
  await review.save();
  return null;
}));

module.exports = router;
