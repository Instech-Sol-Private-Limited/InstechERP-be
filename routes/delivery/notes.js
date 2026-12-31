// Notes and requests between BD, the BD Manager and the project manager, about a project, a client or nothing in particular.
const express = require('express');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const ProjectNote = require('../../models/ProjectNote');
const ProjectPlan = require('../../models/ProjectPlan');
const User = require('../../models/User');
const { protect } = require('../../middleware/auth');
const { fail, findProject, followsProjects, noPasswords, projectFilter, route, same } = require('../../utils/projects/access');
const { planFor } = require('../../utils/projects/progress');
const { TITLES, finishInPlan, receivers, receives, sideOf, tellAbout, visibleNotes, waitsFor } = require('../../utils/projects/notes');
const { bdPeople, mine, readDay, runsBd, worksInBd } = require('../../utils/bd/access');
const { hasFullAccess } = require('../../utils/roles');
const { todayKey } = require('../../utils/calendar');

const router = express.Router();
router.use(protect, (req, res, next) => (followsProjects(req.user) ? next() : next(fail(403, 'Only BD and project managers can open this.'))));

const mayFinish = (user, note) => note.status === 'open' && (same(note.by, user) || receives(user, note) || runsBd(user));
// The manager hands a request on to the BD who talks to the client.
const mayPass = (user, note) => note.status === 'open' && note.to === 'bd_manager' && runsBd(user) && !!note.project?.bd && !same(note.project.bd, user);

const find = async (req) => {
  const note = await ProjectNote.findOne({ $and: [await visibleNotes(req), { _id: req.params.id }] }).populate('project', 'name bd');
  if (!note) throw fail(404, 'This note is not there any more, or it is not yours.');
  return note;
};

router.get('/', route(async (req) => {
  const { project } = req.query;
  const one = project ? await findProject(req, project) : null;
  const sells = worksInBd(req.user);
  const [notes, plan, projects, leads, people] = await Promise.all([
    ProjectNote.find({ $and: [await visibleNotes(req), project ? { project: one._id } : {}] }).populate({ path: 'project', select: 'name bd', populate: { path: 'bd', select: 'name' } }).populate('lead', 'clientName').populate('by person replies.by doneBy', 'name').sort('-createdAt').limit(200).lean(),
    one ? ProjectPlan.findOne({ project: one._id }).select('milestones').lean() : null,
    one ? [one] : Project.find({ ...(await projectFilter(req)), status: 'active' }).select('name bd projectManagers').sort('name').lean(),
    one || !sells ? [] : Lead.find({ ...mine(req, 'bd'), status: { $in: Lead.OPEN } }).select('clientName').sort('clientName').lean(),
    !one && runsBd(req.user) ? bdPeople(req.companyOwnerId) : [],
  ]);
  return {
    today: todayKey(),
    side: sideOf(req.user),
    // Admins and the Operations Manager can also write to the BD Manager.
    aboveBd: hasFullAccess(req.user) || req.user.role === 'admin',
    notes: notes.map((n) => ({ ...n, yours: waitsFor(req.user, n), can: { finish: mayFinish(req.user, n), pass: mayPass(req.user, n) } })),
    projects: projects.map((p) => ({ _id: p._id, name: p.name, bd: !!p.bd && !same(p.bd, req.user), manager: p.projectManagers.length > 0 })),
    milestones: (plan?.milestones || []).filter((m) => !m.doneOn).map((m) => ({ _id: m._id, title: m.title })),
    leads,
    people: people.filter((p) => p.role === 'bd' && !same(p, req.user)).map((p) => ({ _id: p._id, name: p.name })),
  };
}));

router.post('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const { kind, to } = req.body;
  const text = String(req.body.text || '').trim();
  noPasswords(text);
  if (!Object.hasOwn(TITLES, String(kind))) throw fail(400, 'Choose what it is.');
  const from = sideOf(req.user);
  if (to === from && !hasFullAccess(req.user) && req.user.role !== 'admin') throw fail(400, 'Choose somebody else.');
  const project = req.body.project ? await findProject(req, req.body.project) : null;
  const lead = !project && req.body.lead && worksInBd(req.user) ? await Lead.findOne({ _id: req.body.lead, ...mine(req, 'bd') }).lean() : null;
  if (!project && req.body.lead && !lead) throw fail(404, 'Client not found, or they are not yours.');
  if (!project && (from === 'project_manager' || to === 'project_manager')) throw fail(400, 'Choose the project it is about.');

  let person = null;
  if (to === 'bd') {
    person = project?.bd?._id || lead?.bd || req.body.person || null;
    if (!person) throw fail(400, project ? 'Nobody in BD has this project yet. Write to the BD Manager.' : 'Choose who it is for.');
    if (same(person, req.user)) throw fail(400, 'Choose somebody else.');
    if (!project && !lead && !(await User.exists({ _id: person, companyOwner: owner, role: { $in: ['bd', 'bd_manager'] }, status: 'active' }))) throw fail(400, 'Choose somebody from the BD team.');
  }
  const note = new ProjectNote({ owner, project: project?._id, lead: lead?._id, kind, from, to, person, by: req.user._id, text, due: kind === 'note' ? null : readDay(req.body.due), status: kind === 'note' ? 'read' : 'open' });
  await note.validate();

  // Both sides may read it, so it also shows where everybody looks: the list for the client, or the milestone.
  if (project && [from, to].includes('project_manager') && ['client', 'blocker'].includes(kind)) {
    const plan = await planFor(owner, project._id);
    if (kind === 'client') {
      if (plan.materials.length >= 100) throw fail(409, 'The list of what the client has to send is full.');
      plan.materials.push({ title: text.slice(0, 200), due: note.due });
      note.material = plan.materials[plan.materials.length - 1]._id;
    } else if (req.body.milestone) {
      const item = plan.milestones.id(req.body.milestone);
      if (!item) throw fail(404, 'This milestone is no longer in the plan. Refresh and look again.');
      item.blocker = text.slice(0, 300).trim();
      note.milestone = item._id;
    }
    await plan.save();
  }
  await note.save();
  const about = project?.name || lead?.clientName;
  await tellAbout(note, await receivers(owner, note), `${TITLES[kind]}${about ? `: ${about}` : ''}, from ${req.user.name}`, text, req.user);
  return { _id: note._id };
}, 201));

// An answer goes back to the other side. Answering something that was finished opens it again.
router.post('/:id/reply', route(async (req) => {
  const note = await find(req);
  const text = String(req.body.text || '').trim();
  if (!text) throw fail(400, 'Write your answer.');
  noPasswords(text);
  if (note.replies.length >= 100) throw fail(409, 'This conversation is full. Start a new one.');
  const writer = same(note.by, req.user);
  note.replies.push({ by: req.user._id, day: todayKey(), text });
  const finish = req.body.done === true && mayFinish(req.user, note);
  if (note.kind !== 'note') note.set(finish ? { status: 'done', doneOn: todayKey(), doneBy: req.user._id } : { status: 'open', waiting: writer ? 'to' : 'from', doneOn: null, doneBy: null });
  await note.save();
  if (finish) await finishInPlan(note);
  await tellAbout(note, writer ? await receivers(note.owner, note) : [note.by], `${finish ? 'Done' : 'Answer'}${note.project ? `: ${note.project.name}` : ''}, from ${req.user.name}`, text, req.user);
  return null;
}, 201));

router.post('/:id/done', route(async (req) => {
  const note = await find(req);
  if (!mayFinish(req.user, note)) throw fail(note.status === 'open' ? 403 : 409, note.status === 'open' ? 'Only the people it is between can finish it.' : 'This is already done.');
  note.set({ status: 'done', doneOn: todayKey(), doneBy: req.user._id });
  await note.save();
  await finishInPlan(note);
  await tellAbout(note, same(note.by, req.user) ? await receivers(note.owner, note) : [note.by], `Done${note.project ? `: ${note.project.name}` : ''}`, note.text, req.user);
  return null;
}));

router.post('/:id/pass', route(async (req) => {
  const note = await find(req);
  if (!mayPass(req.user, note)) throw fail(409, 'This cannot be passed on.');
  note.set({ to: 'bd', person: note.project.bd, waiting: 'to' });
  await note.save();
  await tellAbout(note, [note.person], `${TITLES[note.kind]}: ${note.project.name}, passed on by ${req.user.name}`, note.text, req.user);
  return null;
}));

module.exports = router;
