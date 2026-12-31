// The way of a won client to the project manager: to hand over, waiting for the project manager, a question for BD, accepted.
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const { addDays, todayKey } = require('../calendar');
const { gaps, reviewState } = require('../projects/sheet');
const { mine, projectsFor } = require('./access');

const DRAFT_TEXT = ['name', 'clientEmail', 'platform', 'type', 'price', 'value', 'currency', 'serviceFeePercent', 'startDate', 'deadline', 'priority', 'manager', 'overview', 'included', 'excluded', 'website', 'channel', 'technology', 'access', 'notes', 'links', 'from'];

// A handover that is not finished yet, kept as it was typed.
function readDraft(body) {
  const text = (value, max = 6000) => String(value ?? '').slice(0, max);
  const draft = Object.fromEntries(DRAFT_TEXT.filter((key) => body[key] !== undefined).map((key) => [key, text(body[key])]));
  draft.milestones = (Array.isArray(body.milestones) ? body.milestones : []).slice(0, 40).map((m) => ({ title: text(m?.title, 200), amount: text(m?.amount, 20), due: text(m?.due, 10) }));
  return draft;
}

async function handovers(req) {
  const today = todayKey();
  const [leads, projects] = await Promise.all([
    Lead.find({ ...mine(req, 'bd'), status: 'won', project: null }).select('clientName title bd bdName value currency closedOn draftOn').populate('bd', 'name').sort('closedOn').lean(),
    Project.find(await projectsFor(req)).select('name clientName clientEmail deadline bd projectManagers status').populate('bd projectManagers', 'name').lean(),
  ]);
  const plans = await ProjectPlan.find({ project: { $in: projects.map((p) => p._id) }, 'review.sentOn': { $ne: null } }).select('project review brief milestones').lean();
  const sent = plans.flatMap((plan) => {
    const project = projects.find((p) => String(p._id) === String(plan.project));
    const state = reviewState(plan);
    if (project.status === 'cancelled' || (state === 'accepted' && plan.review.acceptedOn < addDays(today, -30))) return [];
    const { notes, sentOn, acceptedOn } = plan.review;
    return [{ _id: project._id, name: project.name, clientName: project.clientName, bd: project.bd, managers: project.projectManagers.map((m) => m.name), state, sentOn, acceptedOn, question: state === 'question' ? notes[notes.length - 1]?.text : '', missing: state === 'accepted' ? [] : gaps(project, plan) }];
  });
  return { today, leads, sent: sent.sort((a, b) => !!a.acceptedOn - !!b.acceptedOn || b.sentOn.localeCompare(a.sentOn)) };
}

module.exports = { handovers, readDraft };
