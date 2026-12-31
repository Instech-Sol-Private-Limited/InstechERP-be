const DocTemplate = require('../../models/DocTemplate');
const { fail, runsArea, templatesFor, usesArea, canSeeSalaries } = require('./access');
const { mayUse } = require('./records');
const standard = require('./standard');

const asTemplate = ({ key, ...t }) => ({ ...t, _id: key, standard: key });
const open = (req, t) => usesArea(req.user, t.area) && (!t.pay || canSeeSalaries(req.user)) && mayUse(req.user, t.about);

// The company's own templates, and the standard ones that nobody has changed.
async function listTemplates(req) {
  const [own, replaced] = await Promise.all([DocTemplate.find(templatesFor(req)).lean(), DocTemplate.distinct('standard', { owner: req.companyOwnerId })]);
  return [...own, ...standard.filter((t) => !replaced.includes(t.key)).map(asTemplate)]
    .filter((t) => open(req, t))
    .map((t) => ({ ...t, canEdit: runsArea(req.user, t.area), changed: !!t.standard && t._id !== t.standard }));
}

async function findTemplate(req, id) {
  const known = standard.find((t) => t.key === id);
  const own = known ? await DocTemplate.findOne({ owner: req.companyOwnerId, standard: id }).lean() : /^[a-f\d]{24}$/i.test(String(id)) ? await DocTemplate.findOne({ _id: id, ...templatesFor(req) }).lean() : null;
  const template = own || (known && asTemplate(known));
  if (!template || !open(req, template)) throw fail(404, 'Template not found, or it is not for your department.');
  return template;
}

module.exports = { findTemplate, listTemplates };
