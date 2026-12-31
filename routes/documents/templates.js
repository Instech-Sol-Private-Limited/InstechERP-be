// The company's templates. The standard ones can be changed too; the first change makes the company's own copy.
const express = require('express');
const DocTemplate = require('../../models/DocTemplate');
const { AREAS } = require('../../utils/documents/areas');
const { USES, areasOf, canSeeSalaries, fail, pick, route, runsArea } = require('../../utils/documents/access');
const { doc, keysIn, p, readContent } = require('../../utils/documents/content');
const { KINDS, LABELS, PAY_KEYS, fieldsFor, kindsFor, mayUse } = require('../../utils/documents/records');
const { readPaper } = require('../../utils/documents/paper');
const { findTemplate, listTemplates } = require('../../utils/documents/templates');

const router = express.Router();

// For the small pictures in the list: without the images, which can be large.
const light = (node) => (node.type === 'image' ? null : { ...node, ...(node.content && { content: node.content.map(light).filter(Boolean) }) });

const choices = (user) => ({
  areas: areasOf(USES, user).map((key) => ({ key, label: AREAS[key].label, canEdit: runsArea(user, key) })),
  kinds: kindsFor(user).map((key) => ({ key, label: KINDS[key].label })),
  fields: Object.fromEntries(['none', ...kindsFor(user)].map((k) => [k, fieldsFor(user, k)])),
  labels: LABELS,
});

router.get('/', route(async (req) => ({ ...choices(req.user), templates: (await listTemplates(req)).map((t) => ({ ...t, content: light(t.content) })) })));

router.get('/:id', route(async (req) => {
  const template = await findTemplate(req, req.params.id);
  return { ...choices(req.user), template: { ...template, canEdit: runsArea(req.user, template.area), changed: !!template.standard && template._id !== template.standard } };
}));

const mayChange = (req, area) => {
  if (!runsArea(req.user, area)) throw fail(403, `Only the head of ${AREAS[area]?.label || 'the department'} can change its templates.`);
};

async function read(req, template) {
  template.set(pick(req.body, ['name', 'note', 'area', 'about']));
  mayChange(req, template.area);
  if (!mayUse(req.user, template.about)) throw fail(403, 'Choose something you can open yourself to fill this template with.');
  if (req.body.letterhead !== undefined) template.letterhead = await readPaper(req, req.body.letterhead, template.letterhead);
  template.content = req.body.content === undefined ? template.content || doc(p()) : readContent(req.body.content);
  const keys = [...keysIn(template.content)];
  const known = new Set(fieldsFor(req.user, template.about).map((f) => f.key));
  const wrong = keys.find((k) => !known.has(k));
  if (wrong) throw fail(400, `"${LABELS[wrong] || wrong}" cannot be filled in from what this template is about. Take it out, or change what the template is about.`);
  template.pay = keys.some((k) => PAY_KEYS.has(k)) || (canSeeSalaries(req.user) && (req.body.pay ?? template.pay) === true);
  if (template.pay && !['hr', 'accounts'].includes(template.area)) throw fail(400, 'A template with a salary belongs to HR or Accounts.');
  template.updatedBy = req.user._id;
  await template.save();
  return { _id: template._id, updatedAt: template.updatedAt };
}

router.post('/', route((req) => read(req, new DocTemplate({ owner: req.companyOwnerId, createdBy: req.user._id })), 201));

router.put('/:id', route(async (req) => {
  const found = await findTemplate(req, req.params.id);
  mayChange(req, found.area);
  // The first change of a standard template.
  if (found._id === found.standard) {
    const { _id, ...rest } = found;
    return read(req, new DocTemplate({ ...rest, owner: req.companyOwnerId, createdBy: req.user._id }));
  }
  const template = await DocTemplate.findById(found._id);
  if (req.body.seen && new Date(req.body.seen).getTime() !== template.updatedAt.getTime()) throw fail(409, 'Somebody else changed this template in the meantime. Reload it to see their version.');
  return read(req, template);
}));

router.delete('/:id', route(async (req) => {
  const found = await findTemplate(req, req.params.id);
  mayChange(req, found.area);
  if (found._id === found.standard) throw fail(400, 'A standard template cannot be deleted.');
  await DocTemplate.deleteOne({ _id: found._id });
}));

module.exports = router;
