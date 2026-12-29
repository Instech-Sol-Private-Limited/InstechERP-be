// Email templates. Everyone can keep their own; managers and office staff also write them for others.
const express = require('express');
const MailTemplate = require('../../models/MailTemplate');
const { fail, pick, route, same } = require('../../utils/hr/access');
const { ROLES, hasFullAccess, isPortalRole } = require('../../utils/roles');
const { layout } = require('../../utils/mail/html');
const { KINDS, checkTokens, companyFor, fieldsOf, fill, kindsFor, mayUse } = require('../../utils/mail/records');
const starters = require('../../utils/mail/starters');

const router = express.Router();

const mayShare = (user) => !isPortalRole(user.role);
const mayEdit = (user, t) => same(t.createdBy, user) || (t.audience !== 'me' && hasFullAccess(user));
// A template somebody made for others, and their own.
const visible = (req) => ({ owner: req.companyOwnerId, $or: [{ createdBy: req.user._id }, { audience: 'everyone' }, { audience: 'roles', ...(!hasFullAccess(req.user) && { roles: req.user.role }) }] });

router.get('/', route(async (req) => {
  const list = await MailTemplate.find(visible(req)).populate('createdBy', 'name').sort('name').lean();
  const kinds = kindsFor(req.user);
  return {
    canShare: mayShare(req.user),
    kinds: kinds.map((key) => ({ key, label: KINDS[key].label })),
    fields: Object.fromEntries(['none', ...kinds].map((k) => [k, Object.entries(fieldsOf(k)).map(([key, label]) => ({ key, label }))])),
    templates: list.filter((t) => mayUse(req.user, t.about)).map((t) => ({ ...t, canEdit: mayEdit(req.user, t) })),
    starters: starters.filter((s) => mayUse(req.user, s.about)),
  };
}));

const FIELDS = ['name', 'subject', 'html', 'about', 'branded', 'audience', 'roles'];
async function save(req, template) {
  template.set(pick(req.body, FIELDS));
  if (!mayUse(req.user, template.about)) throw fail(403, 'Choose something you can open yourself to fill this template with.');
  if (template.audience !== 'me' && !mayShare(req.user)) throw fail(403, 'Your templates are for you only.');
  if (template.audience !== 'roles') template.roles = [];
  else if (!template.roles.length || template.roles.some((r) => !ROLES.includes(r))) throw fail(400, 'Choose who can use this template.');
  checkTokens(template.about, template.subject, template.html);
  await template.save();
  return template;
}

router.post('/', route((req) => save(req, new MailTemplate({ owner: req.companyOwnerId, createdBy: req.user._id })), 201));

const find = async (req) => {
  const template = await MailTemplate.findOne({ _id: req.params.id, ...visible(req) });
  if (!template) throw fail(404, 'Template not found.');
  return template;
};
const editable = async (req) => {
  const template = await find(req);
  if (!mayEdit(req.user, template)) throw fail(403, 'Only its author, the Operations Manager or the Super Admin can change this template.');
  return template;
};
router.patch('/:id', route(async (req) => save(req, await editable(req))));
router.delete('/:id', route(async (req) => { await (await editable(req)).deleteOne(); }));

router.post('/:id/fill', route(async (req) => {
  const template = await find(req);
  return { ...(await fill(req, template, String(req.body.record || ""))), branded: template.branded };
}));

// What the email looks like when it arrives.
router.post('/preview', route(async (req) => ({ html: layout(String(req.body.html || ''), req.body.branded === true, await companyFor(req.companyOwnerId)) })));

router.get('/records/:about', route(async (req) => {
  const { about } = req.params;
  if (about === 'none' || !mayUse(req.user, about)) throw fail(403, 'You cannot open these records.');
  return KINDS[about].list(req);
}));

module.exports = router;
