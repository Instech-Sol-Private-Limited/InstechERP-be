// The company's email templates together with the standard ones that nobody has changed.
const MailTemplate = require('../../models/MailTemplate');
const { runsAccounts } = require('../accounts/access');
const { runsBd } = require('../bd/access');
const { fail, runsHr, same } = require('../hr/access');
const { runsProjects } = require('../projects/access');
const { hasFullAccess, isPortalRole } = require('../roles');
const { mayUse } = require('./records');
const starters = require('./starters');

// Whoever runs the department changes its standard templates.
const RUNS = { Hiring: runsHr, Team: runsHr, Office: runsHr, 'New clients': runsBd, Clients: (u) => runsProjects(u) || runsBd(u), Invoices: runsAccounts };
const byKey = new Map(starters.map((s) => [s.key, s]));
// The ones about nothing in particular are for the office; the others follow the records they are filled from.
const opens = (user, s) => mayUse(user, s.about) && (s.about !== 'none' || !isPortalRole(user.role));
const asTemplate = ({ key, ...s }) => ({ ...s, _id: key, standard: key, audience: 'everyone', roles: [], createdBy: null });

const visible = (req) => ({ owner: req.companyOwnerId, $or: [{ createdBy: req.user._id }, { audience: 'everyone' }, { audience: 'roles', ...(!hasFullAccess(req.user) && { roles: req.user.role }) }] });
const mayEdit = (user, t) => (t.standard ? !!RUNS[byKey.get(t.standard)?.group]?.(user) : false) || (t.createdBy && same(t.createdBy, user)) || (t.audience !== 'me' && hasFullAccess(user));

async function listTemplates(req) {
  const [own, replaced] = await Promise.all([
    MailTemplate.find(visible(req)).populate('createdBy', 'name').sort('name').lean(),
    MailTemplate.distinct('standard', { owner: req.companyOwnerId, standard: { $ne: null } }),
  ]);
  return [
    ...own.filter((t) => mayUse(req.user, t.about) && (!t.standard || t.about !== 'none' || !isPortalRole(req.user.role))).map((t) => ({ ...t, changed: !!t.standard, ...(t.standard && { group: byKey.get(t.standard)?.group, note: byKey.get(t.standard)?.note }) })),
    ...starters.filter((s) => !replaced.includes(s.key) && opens(req.user, s)).map(asTemplate),
  ].map((t) => ({ ...t, canEdit: mayEdit(req.user, t) }));
}

// By id, or by the key of a standard one. A plain object when nobody has changed that one yet.
async function findTemplate(req, id) {
  const standard = byKey.get(id);
  const template = standard
    ? (await MailTemplate.findOne({ standard: id, ...visible(req) })) || ((await MailTemplate.exists({ owner: req.companyOwnerId, standard: id })) ? null : opens(req.user, standard) && asTemplate(standard))
    : /^[a-f\d]{24}$/i.test(String(id)) && (await MailTemplate.findOne({ _id: id, ...visible(req) }));
  if (!template) throw fail(404, 'Template not found.');
  return template;
}

module.exports = { findTemplate, listTemplates, mayEdit };
