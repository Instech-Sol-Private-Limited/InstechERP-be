const CodeReview = require('../../models/CodeReview');
const TechSheet = require('../../models/TechSheet');
const { addDays, todayKey } = require('../calendar');
const { WITHOUT_CODE } = require('../projects/work');
const { fail } = require('../projects/access');
const { shiftFor, workingDaysOf } = require('../shifts');

// A review is answered on the next working day at the latest.
async function newRound(owner) {
  const weekdays = workingDaysOf(await shiftFor({ owner }));
  let day = addDays(todayKey(), 1);
  for (let i = 0; i < 7 && !weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay()); i += 1) day = addDays(day, 1);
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
