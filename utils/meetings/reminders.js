// Tells both sides shortly before a meeting starts.
const Meeting = require('../../models/Meeting');
const { tellUsers } = require('../notify');
const { MINUTE, whenText } = require('./times');

const BEFORE = 15 * MINUTE;

async function remind(now = Date.now()) {
  const due = () => ({ status: 'booked', remindedAt: null, start: { $gt: new Date(now), $lte: new Date(now + BEFORE) } });
  for (let m; (m = await Meeting.findOneAndUpdate(due(), { $set: { remindedAt: new Date(now) } }, { timestamps: false }).lean()); ) {
    await tellUsers(m.owner, [m.owner, m.by], { title: `Starts soon: ${m.title}`, message: [whenText(m.start), m.clientName && `with ${m.clientName}`].filter(Boolean).join(', '), link: `/meetings?open=${m._id}` });
  }
}

function start() {
  Meeting.init().catch((err) => console.error('Meetings:', err)); // the rule that a time is taken only once
  setInterval(() => remind().catch((err) => console.error('Meeting reminders:', err)), MINUTE).unref();
}

module.exports = { remind, start };
