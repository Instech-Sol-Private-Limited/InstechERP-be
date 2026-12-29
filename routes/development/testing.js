// Tests that are kept for a project, and the rounds in which they are done.
const express = require('express');
const Release = require('../../models/Release');
const TestCase = require('../../models/TestCase');
const TestRun = require('../../models/TestRun');
const { protect } = require('../../middleware/auth');
const { area, can, developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, route, runsProjects, same, slim } = require('../../utils/development/access');
const { PLANS, choices, testsFor } = require('../../utils/development/testPlans');

const router = express.Router();
router.use(protect, developmentOnly, area('testing'));

const CASE = ['title', 'area', 'steps', 'expected'];
const count = (results, what) => results.filter((r) => r.result === what).length;
const summary = ({ results, ...run }) => ({ ...run, total: results.length, pass: count(results, 'pass'), fail: count(results, 'fail'), blocked: count(results, 'blocked'), open: count(results, 'open') });

// Without ?project= only the list of projects comes back, with the latest runs of all of them.
router.get('/', route(async (req) => {
  const projects = await myProjects(req);
  const chosen = req.query.project ? await findMyProject(req, req.query.project) : null;
  const [cases, runs, releases] = await Promise.all([
    chosen ? TestCase.find({ project: chosen._id }).sort('area createdAt').lean() : [],
    TestRun.find({ project: chosen ? chosen._id : { $in: projects.map((p) => p._id) } }).populate('project', 'name').populate('release', 'version').populate('createdBy', 'name').sort('-createdAt').limit(50).lean(),
    chosen ? Release.find({ project: chosen._id, status: { $ne: 'live' } }).select('version').lean() : [],
  ]);
  return { canTest: can(req, 'testing'), projects: projects.filter((p) => p.status !== 'cancelled').map(slim), kinds: choices, cases, runs: runs.filter((r) => r.project).map(summary), releases };
}));

router.post('/cases', route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  const values = pick(req.body, CASE);
  noPasswords(...Object.values(values));
  await TestCase.create({ ...values, owner: req.companyOwnerId, project: project._id, createdBy: req.user._id });
  return null;
}, 201));

router.post('/cases/start', route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  if (!Object.hasOwn(PLANS, String(req.body.kind))) throw fail(400, 'Choose what kind of project it is.');
  const known = await TestCase.find({ project: project._id }).distinct('title');
  await TestCase.insertMany(testsFor(req.body.kind).filter((t) => !known.includes(t.title)).map((t) => ({ ...t, owner: req.companyOwnerId, project: project._id, createdBy: req.user._id })));
  return null;
}, 201));

router.patch('/cases/:id', route(async (req) => {
  const [test] = await findOnProject(req, TestCase, 'Test');
  const values = pick(req.body, CASE);
  noPasswords(...Object.values(values));
  test.set(values);
  await test.save();
  return null;
}));

router.delete('/cases/:id', route(async (req) => {
  const [test] = await findOnProject(req, TestCase, 'Test');
  await test.deleteOne(); // earlier runs keep their copy
  return null;
}));

router.post('/runs', route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  const wanted = Array.isArray(req.body.cases) ? req.body.cases.map(String) : [];
  const cases = (await TestCase.find({ project: project._id }).sort('area createdAt').lean()).filter((c) => wanted.includes(String(c._id)));
  if (!cases.length) throw fail(400, 'Choose at least one test.');
  const release = req.body.release || null;
  if (release && !(await Release.exists({ _id: release, project: project._id, status: { $ne: 'live' } }))) throw fail(404, 'Release not found.');
  noPasswords(req.body.title, req.body.where);
  const run = await TestRun.create({ ...pick(req.body, ['title', 'where']), release, owner: req.companyOwnerId, project: project._id, createdBy: req.user._id, results: cases.map((c) => pick(c, CASE)) });
  return { _id: run._id };
}, 201));

router.get('/runs/:id', route(async (req) => {
  const [run] = await findOnProject(req, TestRun, 'Test run');
  await run.populate([{ path: 'project', select: 'name' }, { path: 'release', select: 'version' }, { path: 'createdBy results.by', select: 'name' }, { path: 'results.bug', select: 'title status' }]);
  return { ...run.toObject(), canTest: can(req, 'testing'), canReport: can(req, 'bugs', 'view'), canDelete: runsProjects(req.user) || (can(req, 'testing') && same(run.createdBy, req.user._id)) };
}));

const openRun = async (req) => {
  const [run] = await findOnProject(req, TestRun, 'Test run');
  if (run.finishedAt) throw fail(409, 'This test run is finished. Start a new one to test again.');
  return run;
};

// Only this one test is written, so two testers can work on the same run.
router.patch('/runs/:id/results/:result', route(async (req) => {
  const run = await openRun(req);
  const { result } = req.body;
  const note = String(req.body.note || '').trim();
  if (!TestRun.RESULTS.includes(result)) throw fail(400, 'Choose a result.');
  if (note.length > 1000) throw fail(400, 'The note cannot be longer than 1,000 characters.');
  if (['fail', 'blocked'].includes(result) && !note) throw fail(400, result === 'fail' ? 'Say what went wrong.' : 'Say why it cannot be tested.');
  noPasswords(note);
  const saved = await TestRun.updateOne({ _id: run._id, finishedAt: null, 'results._id': req.params.result }, { $set: { 'results.$.result': result, 'results.$.note': note, 'results.$.by': result === 'open' ? null : req.user._id } });
  if (!saved.matchedCount) throw fail(404, 'Test not found.');
  return null;
}));

router.post('/runs/:id/finish', route(async (req) => {
  const run = await openRun(req);
  const left = count(run.results, 'open');
  if (left) throw fail(409, `${left} ${left === 1 ? 'test has' : 'tests have'} no result yet.`);
  run.finishedAt = new Date();
  await run.save();
  return null;
}));

router.delete('/runs/:id', route(async (req) => {
  const [run] = await findOnProject(req, TestRun, 'Test run');
  if (!runsProjects(req.user) && !same(run.createdBy, req.user._id)) throw fail(403, 'Only whoever started it, or the project manager, can delete it.');
  await run.deleteOne();
  return null;
}));

module.exports = router;
