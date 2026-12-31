// Notes and requests between BD, the BD Manager and the project manager.
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const ProjectNote = require('../../models/ProjectNote');
const ProjectPlan = require('../../models/ProjectPlan');
const User = require('../../models/User');
const { todayKey } = require('../calendar');
const { tellUsers } = require('../notify');
const { FULL_ACCESS_ROLES, hasFullAccess } = require('../roles');
const { projectFilter, same } = require('./access');
const { linkTo } = require('./events');

const TITLES = { note: 'Note', request: 'Request', client: 'Needed from the client', blocker: 'Held up' };
// Admins and the people with full access lead BD along with the BD Manager.
const sideOf = (user) => (['bd', 'project_manager'].includes(user.role) ? user.role : 'bd_manager');
const linkOf = (note) => (note.project ? linkTo(note.project, 'notes') : '/bd?tab=requests');

// What BD and its manager say to each other may be about prices, so a project manager only sees what their own side wrote or received.
async function visibleNotes(req) {
  const owner = req.companyOwnerId;
  const side = sideOf(req.user);
  if (side === 'bd_manager') return { owner };
  const projects = await Project.find(await projectFilter(req)).distinct('_id');
  if (side === 'project_manager') return { owner, project: { $in: projects }, $or: [{ from: side }, { to: side }] };
  return { owner, $or: [{ by: req.user._id }, { person: req.user._id }, { project: { $in: projects } }, { lead: { $in: await Lead.find({ owner, bd: req.user._id }).distinct('_id') } }] };
}

// `note` was already found with visibleNotes, so a project manager who sees it runs the project.
const receives = (user, note) => (note.to === 'bd' ? same(note.person, user) : note.to === 'bd_manager' ? sideOf(user) === 'bd_manager' : user.role === 'project_manager' || hasFullAccess(user));
const waitsFor = (user, note) => note.status === 'open' && (note.waiting === 'from' ? same(note.by, user) : !same(note.by, user) && receives(user, note));

async function receivers(owner, note) {
  if (note.to === 'bd') return [note.person];
  const found = note.to === 'bd_manager'
    ? await User.find({ companyOwner: owner, role: 'bd_manager', status: 'active' }).distinct('_id')
    : (await Project.findById(note.project).select('projectManagers').lean())?.projectManagers || [];
  return found.length ? found : User.find({ $or: [{ _id: owner }, { companyOwner: owner }], role: { $in: FULL_ACCESS_ROLES }, status: 'active' }).distinct('_id');
}
const tellAbout = async (note, people, title, message, user) => tellUsers(note.owner, people.filter((p) => p && !same(p, user)), { title, message, link: linkOf(note) });

// What waits for this person, for the lists of their department. `only` keeps the ones sent to that side, for a page that is about it.
async function notesToDo(req, only = null) {
  const today = todayKey();
  const notes = await ProjectNote.find({ $and: [await visibleNotes(req), { status: 'open' }] }).populate('project', 'name status').populate('lead', 'clientName').populate('by', 'name').sort('due createdAt').lean();
  return notes
    .filter((n) => waitsFor(req.user, n) && (req.user.role === 'project_manager' || (n[n.waiting] === 'project_manager') === (only === 'project_manager')) && n.project?.status !== 'cancelled')
    .map((n) => {
      const last = n.replies[n.replies.length - 1];
      const about = n.project?.name || n.lead?.clientName;
      return { title: `${n.waiting === 'from' ? 'Answered' : TITLES[n.kind]}${about ? `: ${about}` : ` from ${n.by?.name || 'BD'}`}`, detail: [(last || n).text.slice(0, 160), n.due && 'needed by'].filter(Boolean).join(', '), day: n.due, href: linkOf(n), late: !!n.due && n.due < today };
    });
}

// Finishing a request also finishes what it put in the plan, and the other way round.
async function finishInPlan(note) {
  if (!note.project || !(note.material || note.milestone)) return;
  const plan = await ProjectPlan.findOne({ project: note.project._id || note.project });
  if (!plan) return;
  const material = note.material && plan.materials.id(note.material);
  if (material && !material.doneOn) material.set({ doneOn: todayKey(), doneBy: note.doneBy });
  const milestone = note.kind === 'blocker' && note.milestone && plan.milestones.id(note.milestone);
  if (milestone && milestone.blocker === note.text.slice(0, 300).trim()) milestone.blocker = '';
  await plan.save();
}
async function closeNotes(req, which) {
  const notes = await ProjectNote.find({ owner: req.companyOwnerId, project: req.params.id, status: 'open', ...which });
  for (const note of notes) {
    note.set({ status: 'done', doneOn: todayKey(), doneBy: req.user._id });
    await note.save();
    await tellAbout(note, [note.by], 'Your request is done', note.text, req.user);
  }
}

module.exports = { TITLES, closeNotes, finishInPlan, notesToDo, receivers, receives, sideOf, tellAbout, visibleNotes, waitsFor };
