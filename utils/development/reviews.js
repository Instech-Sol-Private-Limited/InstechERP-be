const CodeReview = require('../../models/CodeReview');
const TechSheet = require('../../models/TechSheet');
const { addDays, todayKey } = require('../calendar');
const { WITHOUT_CODE } = require('../projects/work');
const { fail } = require('../projects/access');
const { daysAtWork } = require('../holidays');
const { shiftFor } = require('../shifts');

// A review is answered on the next working day at the latest.
async function newRound(owner) {
  const tomorrow = addDays(todayKey(), 1);
  const [day = tomorrow] = await daysAtWork(owner, await shiftFor({ owner }), tomorrow, addDays(tomorrow, 30));
  return { askedAt: new Date(), answerBy: day };
}

const lastRound = (review) => review.rounds[review.rounds.length - 1];
const isLate = (review, today = todayKey()) => review.status === 'waiting' && lastRound(review).answerBy < today;
const onTime = (round) => todayKey(round.answeredAt) <= round.answerBy;

const reviewed = (task) => CodeReview.exists({ task, status: 'approved' });
// Some projects ask for a code review before any task is handed in.
async function checkReviewed(task) {
  if (WITHOUT_CODE.includes(task.work)) return;
  if (!(await TechSheet.exists({ project: task.project, reviewRequired: true }))) return;
  if (!(await reviewed(task._id))) throw fail(409, 'This project needs an approved code review first. Ask for one under Code reviews.');
}

module.exports = { checkReviewed, isLate, lastRound, newRound, onTime };
