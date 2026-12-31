// Who may use which templates, and who may open which documents.
const { hasFullAccess, isPortalRole } = require('../roles');
const { canSeeSalaries } = require('../salaryAccess');
const { fail, pick, route, runsHr, same } = require('../hr/access');
const { runsAccounts } = require('../accounts/access');
const { runsBd, worksInBd } = require('../bd/access');
const { runsProjects } = require('../projects/access');
const { AREA_KEYS } = require('./areas');

const office = (user) => !isPortalRole(user?.role);
const isAdmin = (user) => user?.role === 'admin';

// Who writes documents of a department. Admins may use the HR templates, but only those without a salary.
const USES = { hr: (u) => runsHr(u) || isAdmin(u), accounts: runsAccounts, bd: worksInBd, projects: runsProjects, general: (u) => office(u) || worksInBd(u) };
// Who changes its templates.
const RUNS = { hr: runsHr, accounts: runsAccounts, bd: runsBd, projects: runsProjects, general: (u) => runsHr(u) || isAdmin(u) };
// Who sees everybody's documents of it. The others see their own.
const SEES = { hr: runsHr, accounts: runsAccounts, bd: runsBd, projects: (u) => hasFullAccess(u) || isAdmin(u), general: hasFullAccess };

const areasOf = (test, user) => AREA_KEYS.filter((a) => test[a](user));
const usesArea = (user, area) => !!USES[area]?.(user);
const runsArea = (user, area) => !!RUNS[area]?.(user);
const usesDocuments = (user) => areasOf(USES, user).length > 0;
const managesPaper = (user) => runsHr(user) || isAdmin(user);

const paySafe = (user) => (canSeeSalaries(user) ? {} : { pay: { $ne: true } });
const templatesFor = (req) => ({ owner: req.companyOwnerId, area: { $in: areasOf(USES, req.user) }, ...paySafe(req.user) });
const documentsFor = (req) => ({ owner: req.companyOwnerId, ...paySafe(req.user), $or: [{ createdBy: req.user._id }, { area: { $in: areasOf(SEES, req.user) } }] });

module.exports = { USES, areasOf, canSeeSalaries, documentsFor, fail, managesPaper, pick, route, runsArea, same, templatesFor, usesArea, usesDocuments };
