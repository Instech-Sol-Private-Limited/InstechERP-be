// Tells the automations what happens in development. No prices and no client names.
const { emitEvent } = require('../events');

const managersOf = (project) => (project?.projectManagers || []).map((m) => m._id || m);
const at = (tab, id) => `/development?tab=${tab}${id ? `&open=${id}` : ''}`;
const send = (what, { owner, user, project, record, data, people }) => emitEvent(`dev.${what}`, { owner, actor: user?._id, record, data: { project: project.name, ...data }, people: { projectManagers: managersOf(project), ...people } });

const reviewEvent = (what, review, project, user) => send(`review.${what}`, {
  owner: review.owner, user, project,
  record: { kind: 'code_review', id: review._id, label: review.title, link: at('reviews', review._id) },
  data: { note: review.rounds[review.rounds.length - 1].note, answerBy: review.rounds[review.rounds.length - 1].answerBy },
  people: { author: review.author, reviewer: review.reviewer },
});
const bugEvent = (what, bug, task, project, user, note) => send(`bug.${what}`, {
  owner: task.owner, user, project,
  record: { kind: 'bug', id: task._id, label: task.title, link: at('bugs', task._id) },
  data: { severity: bug.severity, foundBy: bug.foundBy, note },
  people: { reporter: bug.reportedBy },
});
const describeRelease = (release, project) => ({
  record: { kind: 'release', id: release._id, label: `${project.name} ${release.version}`, link: at('releases', release._id) },
  data: { project: project.name, kind: release.kind, plannedFor: release.plannedFor, problem: release.problem?.what, note: release.returnNote },
  people: { projectManagers: managersOf(project), preparer: release.preparedBy },
});
const releaseEvent = (what, release, project, user) => emitEvent(`dev.release.${what}`, { owner: release.owner, actor: user?._id, ...describeRelease(release, project) });

module.exports = { bugEvent, describeRelease, releaseEvent, reviewEvent };
