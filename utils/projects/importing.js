// Brings projects from a prepared file into the ERP. Nothing is announced: these are not new projects, only new here.
const PaymentStage = require('../../models/PaymentStage');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const { fail, hidesPassword, pick } = require('./access');

const MOST = 100;
const FEES = { upwork: 10, fiverr: 20 }; // the usual platform fee, in percent. It can be changed on the project.
const FACTS = ['name', 'clientName', 'platform', 'type', 'currency', 'startDate', 'deadline'];
const BRIEF = ['overview', 'design', 'included', 'excluded', 'notes', 'technology', 'website', 'channel', 'access', 'lockDate', 'links'];

const list = (value) => (Array.isArray(value) ? value : []);
const nameKey = (name) => String(name || '').trim().toLowerCase();
const everyText = (value) => (value && typeof value === 'object' ? Object.values(value).flatMap(everyText) : [value]);

// What would be saved for one project. `finished` work is kept as a record: it has no milestones and no finishing dates,
// because nobody knows when it was done, and guessing would change the figures the team is measured on.
function build(entry, { owner, user, finished = false, manager = null }) {
  const facts = pick(entry, FACTS);
  const project = new Project({
    currency: 'USD',
    ...facts,
    user,
    serviceFeePercent: FEES[facts.platform] || 0,
    projectManagers: manager ? [manager] : [],
    ...(finished && { status: 'completed', deliveryStage: 'delivered', completionPercent: 100 }),
  });
  const plan = new ProjectPlan({ owner, project: project._id, brief: pick(entry.brief, BRIEF) });
  const tasks = [];
  for (const step of list(entry.steps)) {
    const due = step?.due || null;
    let milestone = null;
    if (due && !finished) {
      plan.milestones.push({ title: step.title, due, planned: due });
      milestone = plan.milestones[plan.milestones.length - 1]._id;
    }
    for (const task of list(step?.tasks)) tasks.push(new ProjectTask({ ...pick(task, ['title', 'details']), owner, project: project._id, milestone, due, createdBy: user, status: finished ? 'done' : 'todo' }));
  }
  return { project, plan, tasks };
}

function problemWith(entry) {
  if (everyText(entry).some(hidesPassword)) return 'It has a password in it. Take it out of the file first.';
  const { project, plan, tasks } = build(entry, {});
  // The owner is filled in when it is saved.
  const errors = [project, plan, ...tasks].flatMap((doc) => Object.values(doc.validateSync()?.errors || {})).filter((e) => !['user', 'owner'].includes(e.path));
  return errors[0]?.message || null;
}

// A project that is here already, for example from the BD sheets, gets only what it does not have yet.
// Its price, dates, client and status are never touched, and neither is a scope that was agreed.
async function missing(project, entry) {
  const made = build(entry, { owner: project.user, user: project.user, finished: project.status === 'completed' });
  const [plan, tasks] = await Promise.all([ProjectPlan.findOne({ project: project._id }), ProjectTask.countDocuments({ project: project._id })]);
  const has = (value) => (Array.isArray(value) ? value.length > 0 : !!value);
  const brief = plan?.agreedOn ? [] : BRIEF.filter((key) => has(made.plan.brief[key]) && !has(plan?.brief?.[key]));
  // Milestones and tasks belong together, so they come in only where there are none of either.
  const steps = !tasks && !plan?.milestones?.length;
  return { made, plan, brief, milestones: steps ? made.plan.milestones : [], tasks: steps ? made.tasks : [] };
}

// One answer for each project in the file: can it come in, and if not, why. `adds` is what a project that is here already would get.
async function checkEntries(entries, filter) {
  if (!Array.isArray(entries) || !entries.length) throw fail(400, 'There are no projects in this file.');
  if (entries.length > MOST) throw fail(400, `Import at most ${MOST} projects at a time.`);
  const here = new Map();
  for (const p of await Project.find(filter).select('name user status projectManagers').lean()) if (!here.has(nameKey(p.name))) here.set(nameKey(p.name), p);
  const used = new Set(); // the same project twice in one file
  const answers = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      answers.push({ exists: false, problem: 'This is not a project.' });
      continue;
    }
    const names = [entry.name, ...list(entry.alsoCalled)].map(nameKey).filter(Boolean);
    const match = names.map((n) => here.get(n)).find(Boolean);
    const key = match ? String(match._id) : names[0];
    const twice = !!key && used.has(key);
    if (key) used.add(key);
    const problem = problemWith(entry);
    let adds = null;
    if (match && !problem && !twice) {
      const { brief, milestones, tasks } = await missing(match, entry);
      if (brief.length || milestones.length || tasks.length) adds = { brief: brief.length > 0, milestones: milestones.length, tasks: tasks.length, manager: !match.projectManagers?.length };
    }
    answers.push({ exists: !!match || twice, problem, ...(match && { project: match._id, name: match.name, finished: match.status === 'completed' }), adds });
  }
  return answers;
}

// Fills in a project that is here already.
async function fill(id, entry, { owner, user, manager = null }) {
  const project = await Project.findById(id);
  const { plan: old, brief, milestones, tasks, made } = await missing(project, entry);
  const plan = old || new ProjectPlan({ owner, project: project._id });
  for (const key of brief) plan.brief[key] = made.plan.brief[key];
  plan.milestones.push(...milestones);
  await plan.validate();
  for (const task of tasks) Object.assign(task, { owner, project: project._id, createdBy: user });
  if (tasks.length) await ProjectTask.insertMany(tasks);
  try {
    await plan.save();
  } catch (err) {
    await ProjectTask.deleteMany({ _id: { $in: tasks.map((t) => t._id) } });
    throw err;
  }
  // A payment that waits for a step of the same name follows that step from now on.
  const waiting = milestones.length ? await PaymentStage.find({ project: project._id, milestone: null }) : [];
  for (const stage of waiting) {
    const step = milestones.find((m) => nameKey(m.title) === nameKey(stage.title));
    if (step) await PaymentStage.updateOne({ _id: stage._id }, { milestone: step._id, due: null });
  }
  if (manager && !project.projectManagers.length) await Project.updateOne({ _id: project._id }, { projectManagers: [manager] });
  return project;
}

async function save({ project, plan, tasks }) {
  try {
    await project.save();
    await plan.save();
    // Not one by one: saving a finished task would stamp it with today's date.
    if (tasks.length) await ProjectTask.insertMany(tasks);
  } catch (err) {
    // All of a project or nothing, so it can be tried again.
    await Promise.all([Project.deleteOne({ _id: project._id }), ProjectPlan.deleteOne({ project: project._id }), ProjectTask.deleteMany({ project: project._id })]);
    throw err;
  }
}

module.exports = { build, checkEntries, fill, save };
