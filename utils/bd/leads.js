// The way from the first answer of a client to a project that the project manager can start.
const Lead = require('../../models/Lead');
const PaymentStage = require('../../models/PaymentStage');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const User = require('../../models/User');
const { emitEvent } = require('../events');
const { recalcProjectFinancials } = require('../projectOps');
const { tellUsers } = require('../notify');
const { FULL_ACCESS_ROLES } = require('../roles');
const { projectCreated } = require('../recordEvents');
const { todayKey } = require('../calendar');
const { companyMembers, fail, noPasswords, pick } = require('./access');

const FEES = { upwork: 10, fiverr: 20 };
const cents = (n) => Math.round(Number(n) * 100) / 100;
const lines = (list) => (Array.isArray(list) ? list : []).map((l) => String(l).trim()).filter(Boolean).slice(0, 60);
const nameKey = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

const leadEvent = (what, lead, user) => emitEvent(`bd.lead.${what}`, {
  owner: lead.owner, actor: user?._id,
  record: { kind: 'lead', id: lead._id, label: lead.clientName, link: `/bd?tab=leads&open=${lead._id}` },
  data: { niche: lead.niche, country: lead.country, profile: lead.profile },
  people: { bd: lead.bd },
});

async function projectNamed(owner, name) {
  const all = await Project.find({ user: { $in: await companyMembers(owner) } }).select('name').lean();
  return all.find((p) => nameKey(p.name) === nameKey(name)) || null;
}

// Links a won client to a project that is already in the ERP.
async function linkProject(lead, id) {
  const project = await Project.findOne({ _id: id, user: { $in: await companyMembers(lead.owner) } });
  if (!project) throw fail(404, 'Project not found.');
  if (await Lead.exists({ project: project._id })) throw fail(409, 'Another client is already linked to this project.');
  if (!project.bd) await Project.updateOne({ _id: project._id }, { bd: lead.bd });
  return project;
}

// Builds the project, its brief and its payments from the handover form.
async function buildProject(lead, body, user) {
  const { owner } = lead;
  const name = String(body.name || '').trim();
  if (!name) throw fail(400, 'Give the project a name.');
  if (await projectNamed(owner, name)) throw fail(409, `There already is a project called ${name}. Link this client to it, or choose another name.`);
  const brief = pick(body, ['overview', 'website', 'channel', 'access', 'technology', 'notes', 'links']);
  Object.assign(brief, { included: lines(body.included), excluded: lines(body.excluded) });
  noPasswords(...Object.values(brief).flat().filter((v) => typeof v === 'string'));
  if (!String(brief.overview || '').trim() || !brief.included.length) throw fail(400, 'Write what the client needs, and what is included.');

  const fixed = body.type !== 'hourly';
  const price = cents(body.price);
  if (!(price > 0)) throw fail(400, fixed ? 'Enter the price.' : 'Enter the hourly rate.');
  const payments = (Array.isArray(body.payments) ? body.payments : []).filter((p) => p && (p.title || p.amount)).slice(0, 30);
  if (fixed && !payments.length) throw fail(400, 'Add at least one payment.');
  const sum = cents(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
  if (fixed && sum !== price) throw fail(400, `The payments add up to ${sum}, but the price is ${price}.`);
  if (payments.some((p) => !p.due)) throw fail(400, 'Every payment needs the date its work should be finished.');

  let manager = null;
  if (body.manager) {
    manager = await User.findOne({ _id: body.manager, companyOwner: owner, role: 'project_manager', status: 'active' }).select('_id').lean();
    if (!manager) throw fail(400, 'Choose a project manager from the list.');
  }
  const project = new Project({
    ...pick(body, ['platform', 'type', 'startDate', 'priority']),
    name, user: user._id, bd: lead.bd,
    clientName: lead.clientName, clientEmail: body.clientEmail || null,
    description: String(brief.overview).slice(0, 1000),
    currency: body.currency || 'USD',
    fixedAmount: fixed ? price : null,
    hourlyRate: fixed ? null : price,
    serviceFeePercent: FEES[body.platform] || 0,
    deadline: body.deadline || null,
    deliveryStage: 'planning',
    projectManagers: manager ? [manager._id] : [],
  });
  const plan = new ProjectPlan({ owner, project: project._id, brief: { ...brief, lockDate: lead.closedOn || todayKey() }, milestones: payments.map((p) => ({ title: p.title, due: p.due, planned: p.due, fromSale: true })) });
  const stages = payments.map((p, i) => new PaymentStage({ owner, project: project._id, title: p.title, about: p.about || '', amount: cents(p.amount), currency: project.currency, milestone: plan.milestones[i]._id }));
  await Promise.all([project, plan, ...stages].map((d) => d.validate()));
  return { project, plan, stages };
}

async function saveProject({ project, plan, stages }) {
  try {
    await project.save();
    await plan.save();
    if (stages.length) await PaymentStage.insertMany(stages);
  } catch (err) {
    await Promise.all([Project.deleteOne({ _id: project._id }), ProjectPlan.deleteOne({ project: project._id }), PaymentStage.deleteMany({ project: project._id })]);
    throw err;
  }
}

async function handOver(lead, body, user) {
  const made = body.project ? null : await buildProject(lead, body, user);
  const project = made ? made.project : await linkProject(lead, body.project);
  // First come, first served: two people pressing the button make one project.
  const claimed = await Lead.updateOne({ _id: lead._id, project: null }, { $set: { project: project._id, status: 'won', closedOn: lead.closedOn || todayKey(), followUpOn: null } });
  if (!claimed.modifiedCount) throw fail(409, 'This client has already been handed over.');
  if (!made) return project;
  try {
    await saveProject(made);
  } catch (err) {
    await Lead.updateOne({ _id: lead._id }, { $set: { project: null } });
    throw err;
  }
  await recalcProjectFinancials(project._id, lead.owner);
  projectCreated(project, { owner: lead.owner, actor: user._id });
  // Nobody runs it yet: whoever can choose a project manager has to know.
  const to = project.projectManagers.length ? project.projectManagers : await User.find({ $or: [{ _id: lead.owner }, { companyOwner: lead.owner }], role: { $in: FULL_ACCESS_ROLES }, status: 'active' }).distinct('_id');
  await tellUsers(lead.owner, to, project.projectManagers.length
    ? { title: `New project from BD: ${project.name}`, message: `${lead.clientName}. Read the brief, ask BD what is unclear, and make the plan.`, link: `/delivery?tab=projects&open=${project._id}&view=brief` }
    : { title: `New project without a project manager: ${project.name}`, message: 'Choose who runs it.', link: `/dashboard/projects/${project._id}?tab=resources` });
  return project;
}

module.exports = { cents, FEES, handOver, leadEvent, nameKey, projectNamed };
