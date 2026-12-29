// The technical side of a project, written down by the people who build it.
const express = require('express');
const TechNote = require('../../models/TechNote');
const TechSheet = require('../../models/TechSheet');
const { protect } = require('../../middleware/auth');
const { area, can, developmentOnly, fail, findMyProject, findOnProject, myProjects, noPasswords, pick, route, runsProjects, same, slim } = require('../../utils/development/access');

const router = express.Router();
router.use(protect, developmentOnly, area('notes'));

const SHEET = ['repository', 'testSite', 'liveSite', 'stack', 'setup', 'branches'];

router.get('/', route(async (req) => {
  const projects = await myProjects(req);
  const list = projects.filter((p) => p.status !== 'cancelled').map(slim);
  if (!req.query.project) return { projects: list, sheet: null, notes: [], canWrite: can(req, 'notes'), manages: runsProjects(req.user) };
  const project = await findMyProject(req, req.query.project);
  const [sheet, notes] = await Promise.all([
    TechSheet.findOne({ project: project._id }).lean(),
    TechNote.find({ project: project._id }).populate('createdBy changedBy', 'name').sort('-updatedAt').lean(),
  ]);
  const manages = runsProjects(req.user);
  return { projects: list, sheet, manages, canWrite: can(req, 'notes'), notes: notes.map((n) => ({ ...n, canDelete: manages || same(n.createdBy, req.user._id) })) };
}));

router.put('/sheet/:id', route(async (req) => {
  const project = await findMyProject(req, req.params.id);
  const values = pick(req.body, SHEET);
  noPasswords(...Object.values(values));
  // The people who write the code do not switch off the check on it.
  if (req.body.reviewRequired !== undefined && runsProjects(req.user)) values.reviewRequired = req.body.reviewRequired === true;
  await TechSheet.findOneAndUpdate({ project: project._id }, { $set: values, $setOnInsert: { owner: req.companyOwnerId } }, { upsert: true, runValidators: true });
  return null;
}));

const readNote = (req) => {
  const values = pick(req.body, ['kind', 'title', 'body']);
  noPasswords(values.title, values.body);
  return { ...values, changedBy: req.user._id };
};

router.post('/', route(async (req) => {
  const project = await findMyProject(req, req.body.project);
  await TechNote.create({ ...readNote(req), owner: req.companyOwnerId, project: project._id, createdBy: req.user._id });
  return null;
}, 201));

router.patch('/:id', route(async (req) => {
  const [note] = await findOnProject(req, TechNote, 'Note');
  note.set(readNote(req));
  await note.save();
  return null;
}));

router.delete('/:id', route(async (req) => {
  const [note] = await findOnProject(req, TechNote, 'Note');
  if (!runsProjects(req.user) && !same(note.createdBy, req.user._id)) throw fail(403, 'Only whoever wrote it, or the project manager, can delete it.');
  await note.deleteOne();
  return null;
}));

module.exports = router;
