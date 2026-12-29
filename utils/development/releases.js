const BugReport = require('../../models/BugReport');
const CodeReview = require('../../models/CodeReview');
const ProjectTask = require('../../models/ProjectTask');
const TechSheet = require('../../models/TechSheet');
const TestRun = require('../../models/TestRun');

const CHECKS = ['The code is reviewed and merged', 'It was tested on the test site', 'A backup was made and can be restored', 'Settings and keys are ready on the live server', 'The client knows when it happens'];

const { WITHOUT_CODE } = require('../projects/work');

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What still stands in the way of going live, in words. A hotfix is urgent, so its checklist may stay open.
async function blockersOf(release) {
  const [tasks, bugs, runs, sheet] = await Promise.all([
    ProjectTask.find({ _id: { $in: release.tasks } }).select('status work').lean(),
    BugReport.find({ project: release.project, severity: 'critical' }).populate('task', 'status').lean(),
    TestRun.find({ release: release._id }).select('title finishedAt results.result results.bug').populate('results.bug', 'status').lean(),
    TechSheet.findOne({ project: release.project }).select('reviewRequired').lean(),
  ]);
  const handedIn = (t) => ['review', 'done'].includes(t?.status);
  const unfinished = tasks.filter((t) => !handedIn(t)).length;
  const critical = bugs.filter((b) => b.task && !handedIn(b.task)).length;
  const ticks = release.kind === 'hotfix' ? 0 : release.checks.filter((c) => !c.by).length;
  const testing = runs.filter((r) => !r.finishedAt).length;
  // A failed test is dealt with once its bug is fixed.
  const failed = runs.filter((r) => r.finishedAt).flatMap((r) => r.results).filter((r) => r.result === 'fail' && !handedIn(r.bug)).length;
  // Design, testing and texts have no code to review.
  const withCode = tasks.filter((t) => !WITHOUT_CODE.includes(t.work)).map((t) => t._id);
  const approved = sheet?.reviewRequired ? (await CodeReview.distinct('task', { task: { $in: withCode }, status: 'approved' })).length : withCode.length;
  return [
    !release.rollback && 'Write down how to go back if it goes wrong',
    unfinished && `${count(unfinished, 'task is', 'tasks are')} not handed in yet`,
    withCode.length > approved && `${count(withCode.length - approved, 'task has', 'tasks have')} no approved code review`,
    critical && `${count(critical, 'critical bug is', 'critical bugs are')} still open on this project`,
    testing && `${count(testing, 'test run is', 'test runs are')} not finished`,
    failed && `${count(failed, 'failed test')} without a fix`,
    ticks && `${count(ticks, 'check is', 'checks are')} left on the list`,
  ].filter(Boolean);
}

module.exports = { CHECKS, blockersOf };
