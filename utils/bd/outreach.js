// What the outreach team did in a period: on LinkedIn, on the phone and by email.
const Prospect = require('../../models/Prospect');
const { fail } = require('./access');

const SPOKE = ['later', 'interested', 'not_interested', 'stop']; // they answered, whatever they said
const share = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

// [{ prospect, by, channel, outcome, day }]
async function touchesIn(owner, from, to, by = null) {
  // This finds a few too many, because two tries can fit together. The filter below is exact.
  const rows = await Prospect.find({ owner, 'touches.day': { $gte: from, $lte: to }, ...(by && { 'touches.by': by }) }).select('touches').lean();
  return rows.flatMap((p) => p.touches.filter((t) => t.day >= from && t.day <= to && (!by || String(t.by) === String(by))).map((t) => ({ ...t, prospect: String(p._id) })));
}

// People count once, however often somebody tried.
function measureTouches(touches) {
  const people = (list) => new Set(list.map((t) => t.prospect)).size;
  const sum = (list) => {
    const reached = people(list);
    const answered = people(list.filter((t) => SPOKE.includes(t.outcome)));
    return { touches: list.length, reached, answered, answerRate: share(answered, reached), interested: people(list.filter((t) => t.outcome === 'interested')) };
  };
  return { ...sum(touches), channels: Prospect.CHANNELS.map((channel) => ({ channel, ...sum(touches.filter((t) => t.channel === channel)) })) };
}

// Nobody is written to twice by two people, and never again after they asked us to stop.
async function mustBeNew(owner, prospect) {
  const keys = Prospect.keysOf(prospect);
  if (!keys.length) return;
  const twin = await Prospect.findOne({ owner, _id: { $ne: prospect._id }, keys: { $in: keys } }).select('name closedWhy by').populate('by', 'name').lean();
  if (!twin) return;
  throw fail(409, twin.closedWhy === 'stop' ? `${twin.name} asked us not to contact them again.` : `${twin.name} is already on the list${twin.by ? `, with ${twin.by.name}` : ''}.`);
}

module.exports = { measureTouches, mustBeNew, share, touchesIn };
