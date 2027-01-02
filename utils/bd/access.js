// Who does what in Business Development. BDs see their own proposals, clients and projects; the BD Manager sees everyone's.
const User = require('../../models/User');
const BdSetting = require('../../models/BdSetting');
const { hasFullAccess } = require('../roles');
const { companyMembers, fail, finalSay, noPasswords, pick, route, same } = require('../projects/access');
const { runsAccounts } = require('../accounts/access');
const { inTeam, teamsOf, TEAMS } = require('./teams');
const { isDateKey, todayKey } = require('../calendar');

const runsBd = (user) => hasFullAccess(user) || ['admin', 'bd_manager'].includes(user?.role);
const worksInBd = (user) => runsBd(user) || user?.role === 'bd';
const only = (test, message) => (req, res, next) => (test(req.user) ? next() : next(fail(403, message)));
const bdOnly = only(worksInBd, 'Only the BD team can open this.');
const managersOnly = only(runsBd, 'Only the BD Manager can do this.');
const teamOnly = (team) => only((user) => inTeam(user, team), `You are not in the ${TEAMS[team]} team. The BD Manager can add you.`);
// Accounts sees what clients were asked for, because the money arrives there.
const paymentsOnly = only((user) => worksInBd(user) || runsAccounts(user), 'Only BD and Accounts can open this.');

const BD_ROLES = ['bd', 'bd_manager'];
const bdPeople = (owner) => User.find({ companyOwner: owner, role: { $in: BD_ROLES }, status: 'active' }).select('name role employee bdTeams').sort('name').lean();
const peopleIn = async (owner, team) => (await bdPeople(owner)).filter((p) => teamsOf(p).includes(team));
const bdManagers = (owner) => User.find({ companyOwner: owner, role: 'bd_manager', status: 'active' }).distinct('_id');

// Somebody's own work, or everybody's for whoever runs the department. `field` is where the person is stored.
const mine = (req, field) => ({ owner: req.companyOwnerId, ...(!runsBd(req.user) && { [field]: req.user._id }) });
const projectsFor = async (req) => ({ user: { $in: await companyMembers(req.companyOwnerId) }, ...(!runsBd(req.user) && !runsAccounts(req.user) && { bd: req.user._id }) });

async function settingsFor(owner) {
  return BdSetting.findOneAndUpdate({ owner }, { $setOnInsert: { owner } }, { upsert: true, new: true, setDefaultsOnInsert: true });
}

// A BD writes for themselves; whoever runs the department can choose somebody.
async function readPerson(req, wanted) {
  if (!runsBd(req.user) || !wanted) return req.user._id;
  if (same(wanted, req.user)) return req.user._id;
  if (!(await bdPeople(req.companyOwnerId)).some((p) => same(p, wanted))) throw fail(400, 'Choose somebody from the BD team.');
  return wanted;
}

// Empty is null. `past` days cannot be in the future.
function readDay(value, { past = false } = {}) {
  if (value === '' || value === null || value === undefined) return null;
  if (!isDateKey(value)) throw fail(400, 'Choose a date.');
  if (past && value > todayKey()) throw fail(400, 'This day has not come yet.');
  return value;
}

module.exports = { BD_ROLES, bdManagers, bdOnly, bdPeople, companyMembers, fail, finalSay, managersOnly, mine, noPasswords, paymentsOnly, peopleIn, pick, projectsFor, readDay, readPerson, route, runsAccounts, runsBd, same, settingsFor, teamOnly, worksInBd };
