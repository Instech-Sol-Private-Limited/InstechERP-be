// The handover: BD writes the project sheet with its milestones, the project manager reviews it, and from then on
// both work from that one record.
const ChangeRequest = require('../../models/ChangeRequest');
const Lead = require('../../models/Lead');
const PaymentStage = require('../../models/PaymentStage');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const User = require('../../models/User');
const { FEES, cents, leadEvent, nameKey, winLead } = require('../bd/leads');
const { isDateKey, todayKey } = require('../calendar');
const { tellUsers } = require('../notify');
const { recalcProjectFinancials } = require('../projectOps');
const { projectCreated } = require('../recordEvents');
const { FULL_ACCESS_ROLES, hasFullAccess } = require('../roles');
const { companyMembers, fail, noPasswords, pick } = require('./access');
const { linkTo } = require('./events');
const { PLANS, checklistFor } = require('./plans');

const BD_ROLES = ['bd', 'bd_manager'];
const makesProjects = (user) => hasFullAccess(user) || BD_ROLES.includes(user?.role) || (user?.role === 'admin' && !!user.permissions?.projects);
const lines = (list) => (Array.isArray(list) ? list : []).map((l) => String(l).trim()).filter(Boolean).slice(0, 60);

// waiting (for the project manager), question (for BD), accepted, or null for projects from before there were reviews
const reviewState = (plan) => (!plan?.review?.sentOn ? null : plan.review.acceptedOn ? 'accepted' : plan.review.withBd ? 'question' : 'waiting');

const fullAccess = (owner) => User.find({ $or: [{ _id: owner }, { companyOwner: owner }], role: { $in: FULL_ACCESS_ROLES }, status: 'active' }).distinct('_id');

// Whoever has to look at a new project next.
async function askForReview(owner, project, message) {
  if (project.projectManagers.length) return tellUsers(owner, project.projectManagers, { title: `New handover: ${project.name}`, message, link: linkTo(project, 'overview') });
  return tellUsers(owner, await fullAccess(owner), { title: `Choose a project manager: ${project.name}`, message: 'BD handed this project over, and nobody runs it yet.', link: linkTo(project, 'overview') });
}

// What a project manager usually has to ask for afterwards.
const gaps = (project, plan) => [
  !project.projectManagers.length && 'who runs it',
  !plan.brief?.included?.length && 'what is included',
  !plan.brief?.excluded?.length && 'what is not included',
  !plan.milestones.length && 'the milestones',
  !project.deadline && 'the deadline',
  !plan.brief?.channel && 'where to talk to the client',
  !plan.brief?.access && 'who has the logins',
].filter(Boolean);

async function readManager(owner, id) {
  if (!id) return null;
  const manager = await User.findOne({ _id: id, companyOwner: owner, role: 'project_manager', status: 'active' }).select('_id').lean();
  if (!manager) throw fail(400, 'Choose a project manager from the list.');
  return manager._id;
}

async function readName(owner, value, except = null) {
  const name = String(value || '').trim();
  if (!name) throw fail(400, 'Give the project a name.');
  const all = await Project.find({ user: { $in: await companyMembers(owner) }, _id: { $ne: except } }).select('name').lean();
  if (all.some((p) => nameKey(p.name) === nameKey(name))) throw fail(409, `There already is a project called ${name}.`);
  return name;
}

function readPrice(value, type) {
  const price = cents(value);
  if (!(price > 0)) throw fail(400, type === 'hourly' ? 'Enter the hourly rate.' : 'Enter the price.');
  return price;
}

// `lead` is the client it was won from. `bd` is whose project it is.
async function createProject({ owner, user, body, lead = null, bd = null }) {
  const name = await readName(owner, body.name);
  const type = body.type === 'hourly' ? 'hourly' : 'fixed';
  const price = readPrice(body.price, type);
  const clientName = String(lead?.clientName || body.clientName || '').trim();
  if (!clientName) throw fail(400, "Write the client's name.");

  const brief = pick(body, ['overview', 'website', 'channel', 'access', 'technology', 'notes', 'links']);
  Object.assign(brief, { included: lines(body.included), excluded: lines(body.excluded), lockDate: lead?.closedOn || todayKey() });
  noPasswords(...Object.values(brief).flat().filter((v) => typeof v === 'string'));
  if (!String(brief.overview || '').trim()) throw fail(400, 'Write what the client needs.');

  const ready = Object.hasOwn(PLANS, String(body.from)) ? PLANS[body.from] : null;
  const steps = (Array.isArray(body.milestones) ? body.milestones : []).filter((m) => m && (m.title || m.amount)).slice(0, 40);
  if (steps.some((m) => !String(m.title || '').trim() || !isDateKey(m.due))) throw fail(400, 'Every milestone needs a name and a date.');
  const paid = type === 'fixed' ? steps.filter((m) => m.amount !== '' && m.amount !== null && m.amount !== undefined && Number(m.amount) !== 0) : [];
  const sum = cents(paid.reduce((s, m) => s + Number(m.amount), 0));
  if (type === 'fixed' && sum !== price) throw fail(400, `The milestones add up to ${sum || 0}, but the price is ${price}.`);

  const manager = await readManager(owner, body.manager);
  const manages = !BD_ROLES.includes(user.role);
  const project = new Project({
    ...pick(body, ['platform', 'startDate', 'priority', 'clientEmail']),
    ...(manages && pick(body, ['taxPercent', 'tags'])),
    name, type, clientName, user: user._id, bd,
    description: String(brief.overview).slice(0, 1000),
    currency: body.currency || (FEES[body.platform] ? 'USD' : 'PKR'),
    fixedAmount: type === 'fixed' ? price : null,
    hourlyRate: type === 'hourly' ? price : null,
    serviceFeePercent: body.serviceFeePercent === undefined || body.serviceFeePercent === '' ? FEES[body.platform] || 0 : body.serviceFeePercent,
    deadline: body.deadline || null,
    deliveryStage: 'planning',
    projectManagers: manager ? [manager] : [],
  });
  const today = todayKey();
  const plan = new ProjectPlan({
    owner, project: project._id, brief,
    milestones: steps.map((m) => ({ title: m.title, due: m.due, planned: m.due })),
    checklist: ready ? checklistFor(body.from) : [],
    review: { sentOn: today, sentBy: user._id },
  });
  const stages = steps.flatMap((m, i) => (paid.includes(m) ? [new PaymentStage({ owner, project: project._id, title: m.title, amount: cents(m.amount), currency: project.currency, milestone: plan.milestones[i]._id })] : []));
  // The usual tasks of a ready plan come along with the milestones that were kept.
  const tasks = steps.flatMap((m, i) => (ready?.milestones.find((r) => r.title === m.title)?.tasks || []).map(([title, work = null]) => new ProjectTask({ title, work, owner, project: project._id, milestone: plan.milestones[i]._id, due: m.due, createdBy: user._id })));

  // Somebody who came straight to a project still counts as a client that was won.
  const value = type === 'fixed' ? price : cents(body.value) || null;
  const client = lead || (bd ? new Lead({ owner, bd, clientName, team: project.platform === 'fiverr' ? 'fiverr' : 'upwork', source: body.source || 'returning', repliedOn: today, value, currency: project.currency }) : null);
  await Promise.all([project, plan, ...stages, ...tasks, ...(client ? [client] : [])].map((d) => d.validate()));

  if (client && !lead) await client.save();
  const giveBack = client && (await winLead(client, project, { value, currency: project.currency, agreed: true }));
  try {
    await project.save();
    await plan.save();
    if (stages.length) await PaymentStage.insertMany(stages);
    if (tasks.length) await ProjectTask.insertMany(tasks);
  } catch (err) {
    await Promise.all([Project.deleteOne({ _id: project._id }), ...[ProjectPlan, PaymentStage, ProjectTask].map((model) => model.deleteMany({ project: project._id })), lead ? giveBack() : client && Lead.deleteOne({ _id: client._id })]);
    throw err;
  }
  if (lead?.draft) await Lead.updateOne({ _id: lead._id }, { draft: null, draftOn: null });
  await recalcProjectFinancials(project._id, owner);
  projectCreated(project, { owner, actor: user._id });
  if (client && (!lead || Lead.OPEN.includes(lead.status))) leadEvent('won', client, user);
  await askForReview(owner, project, `${clientName}, from ${user.name}. Check the brief and the milestones, then accept it or ask a question.`);
  return project;
}

// What was typed wrong, until the project manager accepts it.
async function correctProject({ owner, project, body }) {
  const stored = await Project.findById(project._id);
  const changes = pick(body, ['clientName', 'clientEmail', 'deadline', 'startDate']);
  for (const key of ['deadline', 'clientEmail']) if (changes[key] === '') changes[key] = null;
  if (body.name !== undefined) changes.name = await readName(owner, body.name, project._id);
  if (body.price !== undefined) {
    const price = readPrice(body.price, stored.type);
    if (stored.type === 'fixed') {
      const sum = (await PaymentStage.find({ project: project._id }).select('amount').lean()).reduce((s, p) => s + p.amount, 0);
      if (price < sum - 0.005) throw fail(400, `The payments already add up to ${cents(sum)}. Lower a payment first.`);
    }
    changes[stored.type === 'fixed' ? 'fixedAmount' : 'hourlyRate'] = price;
  }
  let manager;
  if (body.manager !== undefined) {
    manager = await readManager(owner, body.manager);
    changes.projectManagers = manager ? [manager] : [];
  }
  stored.set(changes);
  await stored.save();
  if (body.price !== undefined && stored.type === 'fixed') await Lead.updateOne({ project: stored._id }, { value: stored.fixedAmount });
  await recalcProjectFinancials(stored._id, owner);
  if (manager && !project.projectManagers.some((m) => String(m._id || m) === String(manager))) await askForReview(owner, stored, 'Check the brief and the milestones, then accept it or ask a question.');
}

// Whoever won the project hears what happens on it, unless they did it themselves.
async function tellBd(owner, project, user, title, message, view = 'overview') {
  const bd = project.bd?._id || project.bd;
  if (bd && String(bd) !== String(user._id)) await tellUsers(owner, [bd], { title: `${title}: ${project.name}`, message, link: linkTo(project, view) });
}

// The agreed price with the changes the client accepted.
async function agreedPrice(project) {
  const changes = await ChangeRequest.find({ project: project._id, status: 'accepted', currency: project.currency }).select('price').lean();
  return (project.fixedAmount || 0) + changes.reduce((s, c) => s + (c.price || 0), 0);
}

module.exports = { agreedPrice, askForReview, correctProject, createProject, gaps, makesProjects, reviewState, tellBd };
