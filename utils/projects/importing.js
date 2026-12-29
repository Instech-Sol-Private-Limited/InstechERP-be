// Brings projects from a prepared file into the ERP. Nothing is announced: these are not new projects, only new here.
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

// One answer for each project in the file: can it come in, and if not, why.
async function checkEntries(entries, filter) {
  if (!Array.isArray(entries) || !entries.length) throw fail(400, 'There are no projects in this file.');
  if (entries.length > MOST) throw fail(400, `Import at most ${MOST} projects at a time.`);
  const taken = new Set((await Project.find(filter).distinct('name')).map(nameKey));
  return entries.map((entry) => {
    if (!entry || typeof entry !== 'object') return { exists: false, problem: 'This is not a project.' };
    const key = nameKey(entry.name);
    const exists = taken.has(key);
    if (key) taken.add(key); // the same name twice in one file
    return { exists, problem: problemWith(entry) };
  });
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

module.exports = { build, checkEntries, save };
