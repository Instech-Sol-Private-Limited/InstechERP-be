// Keeps a project in step with its tasks and its plan.
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const { addDays, todayKey } = require('../calendar');
const { fail } = require('./access');
const { ownDays } = require('./timeline');

const FINISHED = ['delivered', 'support'];
const SUPPORT_DAYS = 30;
const keyOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null);

const planFor = async (owner, project) => ProjectPlan.findOneAndUpdate({ project }, { $setOnInsert: { owner, project } }, { upsert: true, new: true, setDefaultsOnInsert: true });

// Progress is the share of the work that is done: in hours when every task has an estimate, otherwise in tasks.
async function updateProgress(projectId) {
  const project = await Project.findById(projectId).select('deliveryStage').lean();
  if (!project || FINISHED.includes(project.deliveryStage)) return;
  const tasks = await ProjectTask.find({ project: projectId }).select('status estimateHours').lean();
  if (!tasks.length) return;
  const inHours = tasks.every((t) => t.estimateHours > 0);
  const size = (list) => list.reduce((s, t) => s + (inHours ? t.estimateHours : 1), 0);
  await Project.updateOne({ _id: projectId }, { completionPercent: Math.round((size(tasks.filter((t) => t.status === 'done')) / size(tasks)) * 100), lastActivityAt: new Date() });
}

// Says what is still open, so nothing is delivered half finished.
async function checkReady(owner, projectId) {
  const [open, plan] = await Promise.all([ProjectTask.countDocuments({ project: projectId, status: { $ne: 'done' } }), planFor(owner, projectId)]);
  const checks = plan.checklist.filter((c) => !c.doneOn && !c.skipped).length;
  const left = [open && `${open} ${open === 1 ? 'task is' : 'tasks are'} still open`, !plan.checklist.length ? 'there is no launch checklist yet' : checks && `${checks} ${checks === 1 ? 'check is' : 'checks are'} left on the launch checklist`].filter(Boolean);
  if (left.length) throw fail(409, `Not ready to deliver: ${left.join(', and ')}.`);
}

// Remembers when a project was delivered, whichever page the stage was changed on.
async function noteStage(owner, before, project) {
  const was = FINISHED.includes(before?.deliveryStage);
  const is = FINISHED.includes(project.deliveryStage);
  if (was === is) return;
  const today = todayKey();
  const deadline = keyOf(project.deadline);
  // Days the client caused moved the deadline. Days we took ourselves still count as late.
  const plan = await planFor(owner, project._id);
  const fair = deadline && addDays(deadline, -ownDays(plan));
  const paid = plan.support?.kind === 'paid'; // keeps the dates that were agreed
  await ProjectPlan.updateOne({ project: project._id }, is ? { deliveredOn: today, deliveredLate: deadline ? today > fair : null, ...(!paid && { supportUntil: addDays(today, SUPPORT_DAYS) }) } : { deliveredOn: null, deliveredLate: null, ...(!paid && { supportUntil: null }), acceptedOn: null });
  if (is) {
    await Project.updateOne({ _id: project._id }, { completionPercent: 100 });
    // Loaded here, because the BD files need this one.
    await require('../bd/stages').announceReady(owner, project._id, {});
  }
  else await updateProgress(project._id);
}

module.exports = { FINISHED, checkReady, keyOf, noteStage, planFor, updateProgress };
