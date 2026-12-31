// The order of the cards on the scrum board. A task keeps a number, and a card that is dropped gets one between its neighbours.
const ProjectTask = require('../../models/ProjectTask');

const GAP = 1024;
// A task that was never moved comes where it was added.
const rankOf = (task) => task.rank ?? new Date(task.createdAt).getTime();
const inOrder = (a, b) => rankOf(a) - rankOf(b) || String(a._id).localeCompare(String(b._id));

// Tasks of a ready plan are added in the same moment, so there is no room between them until everything is numbered.
async function renumber(owner) {
  const tasks = await ProjectTask.find({ owner, status: { $ne: 'done' } }).select('rank createdAt').lean();
  if (tasks.length) await ProjectTask.collection.bulkWrite(tasks.sort(inOrder).map((t, i) => ({ updateOne: { filter: { _id: t._id }, update: { $set: { rank: (i + 1) * GAP } } } })));
}

// The number for a card between two others. Without neighbours there is nothing to decide.
async function rankBetween(owner, above, below) {
  const read = async () => {
    const found = await ProjectTask.find({ owner, _id: { $in: [above, below].filter(Boolean) } }).select('rank createdAt').lean();
    return [above, below].map((id) => found.find((t) => String(t._id) === String(id))).map((t) => (t ? rankOf(t) : null));
  };
  let [over, under] = await read();
  if (over !== null && under !== null) {
    let middle = (over + under) / 2;
    if (middle > over && middle < under) return middle;
    await renumber(owner);
    [over, under] = await read();
    middle = (over + under) / 2;
    // Somebody else changed the order in the meantime: right below the upper one is the closest to what was meant.
    return middle > over && middle < under ? middle : over + GAP / 2;
  }
  if (over !== null) return over + GAP;
  return under !== null ? under - GAP : null;
}

module.exports = { inOrder, rankBetween, rankOf };
