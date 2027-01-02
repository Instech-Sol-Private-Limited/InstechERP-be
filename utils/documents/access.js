// Who may use which templates, and who may open which documents.
const { hasFullAccess, isPortalRole } = require('../roles');
const { canSeeSalaries } = require('../salaryAccess');
const { fail, pick, route, runsHr, same } = require('../hr/access');
const { runsAccounts } = require('../accounts/access');
const { runsBd, worksInBd } = require('../bd/access');
const { followsProjects, projectFilter, runsProjects, seesPrices } = require('../projects/access');
const OfficeDocument = require('../../models/OfficeDocument');
const Project = require('../../models/Project');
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
// The company's letterhead is for HR, admins, the Operations Manager and the Super Admin. The others write on empty paper.
const managesPaper = (user) => runsHr(user) || isAdmin(user);

const paySafe = (user) => (canSeeSalaries(user) ? {} : { pay: { $ne: true } });
const templatesFor = (req) => ({ owner: req.companyOwnerId, area: { $in: areasOf(USES, req.user) }, ...paySafe(req.user) });
// What an employee hands in goes to HR, Accounts or Operations (area general), also when the employee works in an office role themselves.
async function documentsFor(req) {
  const projects = followsProjects(req.user) ? await Project.find(await projectFilter(req)).distinct('_id') : [];
  return {
    owner: req.companyOwnerId,
    ...paySafe(req.user),
    $and: [
      { $or: [{ createdBy: req.user._id, fromEmployee: { $ne: true } }, { area: { $in: areasOf(SEES, req.user) } }, ...(isAdmin(req.user) ? [{ area: 'general', fromEmployee: true }] : []), { onProject: true, record: { $in: projects } }] },
      ...(seesPrices(req.user) ? [] : [{ $or: [{ prices: { $ne: true } }, { createdBy: req.user._id }] }]),
    ],
  };
}
// The author, the head of the department, and for a document of a project everybody who can open it there.
const mayDelete = (user, d) => (same(d.createdBy, user) && !d.fromEmployee) || runsArea(user, d.area);
const mayChange = (user, d) => mayDelete(user, d) || (d.onProject && followsProjects(user));
async function findDocument(req, change = false) {
  const document = await OfficeDocument.findOne({ _id: req.params.id, ...(await documentsFor(req)) });
  if (!document) throw fail(404, 'Document not found, or it is not yours to open.');
  if (change && !mayChange(req.user, document)) throw fail(403, 'Only its author or the head of the department can change this document.');
  return document;
}

module.exports = { USES, areasOf, canSeeSalaries, documentsFor, fail, findDocument, managesPaper, mayChange, mayDelete, pick, route, runsArea, runsAccounts, runsHr, same, seesPrices, templatesFor, usesArea, usesDocuments };
