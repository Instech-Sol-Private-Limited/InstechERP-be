// How the AI gets better at helping: from what people say about its drafts, from how much of them they keep, and from what
// they tell it to remember. It ends up as short rules that go along with the next question. Everybody can read theirs.
const AiLesson = require('../../models/AiLesson');
const AiUse = require('../../models/AiUse');

const WHY = {
  long: { label: 'Too long', rule: 'Write shorter. Leave out everything that is not needed.', against: 'short' },
  short: { label: 'Too short', rule: 'Write a little more, with the details that matter.', against: 'long' },
  formal: { label: 'Too formal', rule: 'Write less formally, the way a friendly colleague would.', against: 'casual' },
  casual: { label: 'Too casual', rule: 'Write more formally.', against: 'formal' },
  hard: { label: 'Difficult words', rule: 'Use simple, everyday words and short sentences.' },
  facts: { label: 'Wrong facts', rule: 'Be extra careful with facts. Use only what the person gave you, and leave a blank in square brackets for anything else.' },
};
const TWICE = 2; // the same complaint this often becomes a rule
const RECENT = 10; // of the last so many answers
const MANY = 3; // so many people with the same rule make a suggestion for everybody

// Somebody who switched a rule off does not get it back by itself.
async function learn({ owner, user, feature, key, from }) {
  const same = { owner, user, feature, key };
  if (await AiLesson.exists(same)) return;
  const { against, rule } = WHY[key];
  if (against) await AiLesson.updateMany({ ...same, key: against, status: 'on' }, { $set: { status: 'off' } });
  await AiLesson.create({ ...same, text: rule, from });
  await suggestForAll(owner, feature, key);
}

async function suggestForAll(owner, feature, key) {
  const people = await AiLesson.distinct('user', { owner, feature, key, status: 'on', user: { $ne: null } });
  if (people.length < MANY || (await AiLesson.exists({ owner, user: null, feature, key }))) return;
  await AiLesson.create({ owner, user: null, feature, key, text: WHY[key].rule, from: 'colleagues', status: 'suggested' });
}

// After somebody said what was wrong with an answer.
async function learnFromFeedback(use) {
  if (use.good !== false || !WHY[use.why]) return;
  const recent = await AiUse.find({ user: use.user, feature: use.feature, good: { $ne: null } }).sort('-createdAt').limit(RECENT).select('why good').lean();
  if (recent.filter((u) => u.good === false && u.why === use.why).length >= TWICE) await learn({ owner: use.owner, user: use.user, feature: use.feature, key: use.why, from: 'feedback' });
}

// After a draft was sent or saved. When somebody keeps cutting drafts, the next ones should be shorter from the start.
async function learnFromEdits(use) {
  const recent = await AiUse.find({ user: use.user, feature: use.feature, length: { $ne: null } }).sort('-createdAt').limit(5).select('length').lean();
  if (recent.length < 3) return;
  const middle = recent.map((u) => u.length).sort((a, b) => a - b)[Math.floor(recent.length / 2)];
  if (middle <= 70) await learn({ owner: use.owner, user: use.user, feature: use.feature, key: 'long', from: 'edits' });
}

const rulesFor = async (owner, user, feature) => (await AiLesson.find({ owner, user: { $in: [null, user] }, feature: { $in: ['', feature] }, status: 'on' }).sort('-updatedAt').limit(20).select('text').lean()).map((l) => l.text);

module.exports = { WHY, learnFromEdits, learnFromFeedback, rulesFor };
