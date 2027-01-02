// What somebody in BD has to do today, most urgent first.
const BdMoney = require('../../models/BdMoney');
const Lead = require('../../models/Lead');
const Prospect = require('../../models/Prospect');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const { addDays, todayKey } = require('../calendar');
const { runsBd, worksInBd, mine, projectsFor } = require('./access');
const { inTeam } = require('./teams');
const { linkTo, stagesOf } = require('./stages');
const { weeksToAdd } = require('./hours');
const { planOf } = require('../support/tickets');
const { notesToDo } = require('../projects/notes');

async function openStages(req) {
  const projects = await Project.find({ ...(await projectsFor(req)), status: { $ne: 'cancelled' } }).select('name type hourlyRate currency').lean();
  const today = todayKey();
  const [stages, weeks, asked, ending] = await Promise.all([
    stagesOf(req.companyOwnerId, projects.map((p) => p._id)),
    weeksToAdd(projects),
    ProjectPlan.find({ project: { $in: projects.map((p) => p._id) }, 'review.withBd': true, 'review.acceptedOn': null }).select('project review').lean(),
    ProjectPlan.find({ project: { $in: projects.map((p) => p._id) }, supportUntil: { $gte: today, $lte: addDays(today, 14) } }).select('project supportUntil support.kind').sort('supportUntil').lean(),
  ]);
  const nameOf = (x) => projects.find((p) => String(p._id) === String(x.project));
  return { stages: stages.filter((s) => s.state !== 'paid'), weeks, asked: asked.map((a) => ({ project: nameOf(a), note: a.review.notes[a.review.notes.length - 1] })), ending: ending.map((e) => ({ ...planOf(e), project: nameOf(e) })) };
}

async function todoFor(req) {
  if (!worksInBd(req.user)) return { items: [], stages: [] };
  const today = todayKey();
  const manages = runsBd(req.user);
  const [{ stages, weeks, asked, ending }, leads, notes, purchases, toTry] = await Promise.all([
    openStages(req),
    Lead.find({ ...mine(req, 'bd'), $or: [{ status: { $in: Lead.OPEN }, followUpOn: { $ne: null, $lte: today } }, { status: 'won', project: null }] }).select('clientName bd bdName status followUpOn closedOn draftOn').populate('bd', 'name').sort('followUpOn').lean(),
    notesToDo(req),
    BdMoney.find({ owner: req.companyOwnerId, by: req.user._id, status: 'question' }).select('profile question').lean(),
    inTeam(req.user, 'outreach') ? Prospect.find({ ...mine(req, 'by'), status: 'open', nextOn: { $ne: null, $lte: today } }).select('nextOn').sort('nextOn').lean() : [],
  ]);
  const who = (lead) => (manages ? lead.bd?.name || lead.bdName : '');
  const items = [
    ...notes,
    ...purchases.map((p) => ({ title: `Accounts asks about the connects for ${p.profile}`, detail: p.question, day: null, href: '/bd?tab=connects', late: false })),
    ...asked.map((a) => ({ title: `Answer the project manager: ${a.project.name}`, detail: a.note?.text || 'There is a question about the handover', day: a.note?.day, href: linkTo(a.project), late: false })),
    ...weeks.map((w) => ({ title: `Add last week's hours: ${w.project.name}`, detail: `${w.hours} h were logged in the week of`, day: w.from, href: linkTo(w.project), late: false })),
    ...stages.filter((s) => s.state === 'ready').map((s) => ({ title: `Ask for the payment: ${s.title}`, detail: `${s.project.name}. The work is finished`, day: s.readyOn, href: linkTo(s.project), late: s.readyOn <= addDays(today, -2) })),
    ...stages.filter((s) => s.state === 'requested' && s.late).map((s) => ({ title: `Not paid yet: ${s.title}`, detail: `${s.project.name}. It was expected by`, day: s.expectedOn, href: linkTo(s.project), late: true })),
    ...leads.filter((l) => l.status === 'won').map((l) => ({ title: `Hand over ${l.clientName} to the project manager`, detail: [l.draftOn ? 'Started, not sent yet. Won' : 'Won', who(l)].filter(Boolean).join(' by '), day: l.closedOn, href: `/dashboard/projects/new?lead=${l._id}`, late: l.closedOn <= addDays(today, -2) })),
    ...ending.map((e) => ({ title: `Offer ${e.kind === 'paid' ? 'to renew' : 'a paid plan for'} the support: ${e.project.name}`, detail: `The ${e.kind} support ends on`, day: e.until, href: '/delivery?tab=support&view=plans', late: false })),
    ...leads.filter((l) => l.status !== 'won').map((l) => ({ title: `Follow up with ${l.clientName}`, detail: who(l) || 'Planned for', day: l.followUpOn, href: `/bd?tab=leads&open=${l._id}`, late: l.followUpOn < today })),
    // One line for all of them: there can be a hundred on a day.
    ...(toTry.length ? [{ title: `Try ${toTry.length} ${toTry.length === 1 ? 'person' : 'people'} again`, detail: 'Outreach. The first was planned for', day: toTry[0].nextOn, href: '/bd?tab=outreach', late: toTry[0].nextOn < today }] : []),
  ];
  return { items, stages };
}

module.exports = { todoFor };
