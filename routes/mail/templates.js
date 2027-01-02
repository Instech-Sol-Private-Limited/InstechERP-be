// Email templates. Everyone can keep their own; managers and office staff also write them for others.
const express = require('express');
const MailTemplate = require('../../models/MailTemplate');
const { fail, pick, route } = require('../../utils/hr/access');
const { ROLES, isPortalRole } = require('../../utils/roles');
const { layout } = require('../../utils/mail/html');
const { KINDS, checkTokens, companyFor, fieldsOf, fill, kindsFor, mayUse } = require('../../utils/mail/records');
const { findTemplate, listTemplates, mayEdit } = require('../../utils/mail/templates');

const router = express.Router();

const mayShare = (user) => !isPortalRole(user.role);

router.get('/', route(async (req) => {
  const kinds = kindsFor(req.user);
  return {
    canShare: mayShare(req.user),
    kinds: kinds.map((key) => ({ key, label: KINDS[key].label })),
    fields: Object.fromEntries(['none', ...kinds].map((k) => [k, Object.entries(fieldsOf(k)).map(([key, label]) => ({ key, label }))])),
    templates: await listTemplates(req),
  };
}));

const FIELDS = ['name', 'subject', 'html', 'about', 'branded', 'audience', 'roles'];
async function save(req, template) {
  template.set(pick(req.body, FIELDS));
  if (!mayUse(req.user, template.about)) throw fail(403, 'Choose something you can open yourself to fill this template with.');
  if (template.standard && template.audience === 'me') throw fail(400, 'This template is for the company. Make a copy of it to keep one for yourself.');
  if (template.audience !== 'me' && !mayShare(req.user)) throw fail(403, 'Your templates are for you only.');
  if (template.audience !== 'roles') template.roles = [];
  else if (!template.roles.length || template.roles.some((r) => !ROLES.includes(r))) throw fail(400, 'Choose who can use this template.');
  checkTokens(template.about, template.subject, template.html);
  await template.save();
  return template;
}

router.post('/', route((req) => save(req, new MailTemplate({ owner: req.companyOwnerId, createdBy: req.user._id })), 201));

const editable = async (req) => {
  const template = await findTemplate(req, req.params.id);
  if (!mayEdit(req.user, template)) throw fail(403, template.standard ? 'Only whoever runs the department can change this template.' : 'Only its author, the Operations Manager or the Super Admin can change this template.');
  return template;
};
router.patch('/:id', route(async (req) => {
  const found = await editable(req);
  if (found instanceof MailTemplate) return save(req, found);
  // The first change of a standard template makes the company's own copy.
  const { name, subject, html, about, branded, audience, standard } = found;
  return save(req, new MailTemplate({ name, subject, html, about, branded, audience, standard, owner: req.companyOwnerId, createdBy: req.user._id }));
}));
router.delete('/:id', route(async (req) => {
  const template = await editable(req);
  if (!(template instanceof MailTemplate)) throw fail(400, 'A standard template cannot be deleted.');
  await template.deleteOne();
}));

router.post('/:id/fill', route(async (req) => {
  const template = await findTemplate(req, req.params.id);
  return { ...(await fill(req, template, String(req.body.record || ''))), branded: template.branded };
}));

// What the email looks like when it arrives.
router.post('/preview', route(async (req) => ({ html: layout(String(req.body.html || ''), req.body.branded === true, await companyFor(req.companyOwnerId)) })));

router.get('/records/:about', route(async (req) => {
  const { about } = req.params;
  if (about === 'none' || !mayUse(req.user, about)) throw fail(403, 'You cannot open these records.');
  return KINDS[about].list(req);
}));

module.exports = router;
