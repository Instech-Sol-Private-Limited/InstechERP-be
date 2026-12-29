// Releases: prepared by a developer, approved by whoever runs the project, put live, and followed up when something breaks.
const express = require('express');
const ProjectTask = require('../../models/ProjectTask');
const Release = require('../../models/Release');
const TestRun = require('../../models/TestRun');
const { protect } = require('../../middleware/auth');
const { area, can, developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, route, runsProjects, same, slim } = require('../../utils/development/access');
const { releaseEvent } = require('../../utils/development/events');
const { CHECKS, blockersOf } = require('../../utils/development/releases');
const { todayKey } = require('../../utils/calendar');

const router = express.Router();
router.use(protect, developmentOnly, area('releases'));

router.get('/', route(async (req) => {
  const projects = await myProjects(req);
  const ids = projects.map((p) => p._id);
  const [releases, tasks] = await Promise.all([
    Release.find({ project: { $in: ids } }).populate('project', 'name').populate('tasks', 'title status kind').populate('preparedBy approvedBy liveBy checks.by', 'name').sort('-createdAt').limit(200).lean(),
    ProjectTask.find({ project: { $in: ids }, $or: [{ status: { $ne: 'done' } }, { doneAt: { $gte: new Date(Date.now() - 60 * 86400000) } }] }).select('title project status kind').sort('title').lean(),
  ]);
  const runs = await TestRun.find({ release: { $in: releases.map((r) => r._id) } }).select('release title finishedAt').lean();
  const shipped = new Set(releases.filter((r) => r.status === 'live').flatMap((r) => r.tasks.map((t) => String(t._id))));
  return {
    today: todayKey(),
    manages: runsProjects(req.user),
    canPrepare: can(req, 'releases'),
    projects: projects.filter((p) => ['active', 'paused'].includes(p.status)).map(slim),
    tasks: tasks.filter((t) => !shipped.has(String(t._id))),
    releases: await Promise.all(releases.map(async (r) => ({ ...r, runs: runs.filter((x) => same(x.release, r._id)), blockers: r.status === 'live' ? [] : await blockersOf({ ...r, tasks: r.tasks.map((t) => t._id), project: r.project._id }) }))),
  };
}));

async function readRelease(req, project) {
  const values = pick(req.body, ['version', 'kind', 'notes', 'rollback', 'plannedFor']);
  if (values.plannedFor === '') values.plannedFor = null;
  noPasswords(values.version, values.notes, values.rollback);
  if (req.body.tasks !== undefined) {
    const wanted = [...new Set([].concat(req.body.tasks || []).map(String))];
    if ((await ProjectTask.countDocuments({ _id: { $in: wanted }, project: project._id })) !== wanted.length) throw fail(400, 'One of these tasks is not on this project any more.');
    values.tasks = wanted;
  }
  return values;
}

router.post('/', route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  const release = await Release.create({ ...(await readRelease(req, project)), checks: CHECKS.map((title) => ({ title })), owner: req.companyOwnerId, project: project._id, preparedBy: req.user._id });
  return { _id: release._id };
}, 201));

const findRelease = async (req, ...statuses) => {
  const [release, project] = await findOnProject(req, Release, 'Release');
  if (statuses.length && !statuses.includes(release.status)) throw fail(409, 'This release has moved on. Refresh and look again.');
  return [release, project];
};
const checkBlockers = async (release) => {
  const [first] = await blockersOf(release);
  if (first) throw fail(409, `Not ready yet: ${first.charAt(0).toLowerCase()}${first.slice(1)}.`);
};

router.patch('/:id', route(async (req) => {
  const [release, project] = await findRelease(req, 'draft');
  release.set(await readRelease(req, project));
  await release.save();
  return null;
}));

router.put('/:id/checks/:check', route(async (req) => {
  await findRelease(req, 'draft');
  const saved = await Release.updateOne({ _id: req.params.id, status: 'draft', 'checks._id': req.params.check }, { $set: { 'checks.$.by': req.body.done === true ? req.user._id : null } });
  if (!saved.matchedCount) throw fail(404, 'Check not found.');
  return null;
}));

router.post('/:id/send', route(async (req) => {
  const [release, project] = await findRelease(req, 'draft');
  await checkBlockers(release);
  release.set({ status: 'waiting', returnNote: '', preparedBy: req.user._id });
  await release.save();
  releaseEvent('waiting', release, project, req.user);
  return null;
}));

// Also used to take an approved release back while it is not live yet.
router.post('/:id/decide', route(async (req) => {
  const [release, project] = await findRelease(req, 'waiting', 'approved');
  if (!runsProjects(req.user)) throw fail(403, 'The project manager decides about this.');
  const ok = req.body.ok === true;
  const note = String(req.body.note || '').trim();
  if (!ok && !note) throw fail(400, 'Say why, so they know what to change.');
  noPasswords(note);
  if (ok) await checkBlockers(release);
  release.set(ok ? { status: 'approved', approvedBy: req.user._id, returnNote: '' } : { status: 'draft', approvedBy: null, returnNote: note });
  await release.save();
  releaseEvent(ok ? 'approved' : 'returned', release, project, req.user);
  return null;
}));

router.post('/:id/withdraw', route(async (req) => {
  const [release] = await findRelease(req, 'waiting');
  if (!same(release.preparedBy, req.user._id) && !runsProjects(req.user)) throw fail(403, 'Only whoever sent it can take it back.');
  release.status = 'draft';
  await release.save();
  return null;
}));

router.post('/:id/live', route(async (req) => {
  const [release, project] = await findRelease(req, 'approved');
  await checkBlockers(release);
  release.set({ status: 'live', liveAt: new Date(), liveBy: req.user._id });
  await release.save();
  releaseEvent('live', release, project, req.user);
  return null;
}));

router.post('/:id/problem', route(async (req) => {
  const [release, project] = await findRelease(req, 'live');
  const what = String(req.body.what || '').trim();
  if (!what) throw fail(400, 'Say what went wrong.');
  if (release.problem.at) throw fail(409, 'A problem is already recorded for this release.');
  noPasswords(what);
  release.problem = { what, at: new Date(), fix: '', solvedAt: null };
  await release.save();
  releaseEvent('problem', release, project, req.user);
  return null;
}));

router.post('/:id/solved', route(async (req) => {
  const [release, project] = await findRelease(req, 'live');
  if (!release.problem.at || release.problem.solvedAt) throw fail(409, 'There is no open problem on this release.');
  if (!['rollback', 'hotfix'].includes(req.body.fix)) throw fail(400, 'Say how it was solved.');
  release.problem.fix = req.body.fix;
  release.problem.solvedAt = new Date();
  await release.save();
  releaseEvent('solved', release, project, req.user);
  return null;
}));

router.delete('/:id', route(async (req) => {
  const [release] = await findRelease(req, 'draft');
  if (!same(release.preparedBy, req.user._id) && !runsProjects(req.user)) throw fail(403, 'Only whoever prepared it, or the project manager, can delete it.');
  await release.deleteOne();
  await TestRun.updateMany({ release: release._id }, { release: null });
  return null;
}));

module.exports = router;
