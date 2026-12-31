const User = require('../../models/User');
const { keepCopy } = require('./health');

const HOURS = 6;

async function keepAll() {
  for (const owner of await User.find({ role: 'superadmin', status: 'active' }).distinct('_id')) {
    await keepCopy(owner).catch((err) => { if (err.code !== 11000) console.error('Weekly figures:', err); });
  }
}

// Looks a few times a day whether this week has its copy, and first shortly after a restart.
function start() {
  const run = () => keepAll().catch((err) => console.error('Weekly figures:', err));
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, HOURS * 3600 * 1000).unref();
}

module.exports = { keepAll, start };
