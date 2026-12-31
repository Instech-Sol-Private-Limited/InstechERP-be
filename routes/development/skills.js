// What developers can do and want to learn. They say it themselves, and their manager confirms it.
const express = require('express');
const DeveloperSkill = require('../../models/DeveloperSkill');
const { protect } = require('../../middleware/auth');
const { todayKey } = require('../../utils/calendar');
const { developmentOnly, fail, myProjects, route, runsProjects, same } = require('../../utils/development/access');
const { developersOf } = require('../../utils/development/team');

const router = express.Router();
router.use(protect, developmentOnly);

const COMMON = ['Figma', 'Photoshop', 'Illustrator', 'HTML and CSS', 'Tailwind CSS', 'JavaScript', 'TypeScript', 'React', 'Next.js', 'Node.js', 'PHP', 'Laravel', 'Python', 'React Native', 'Flutter', 'WordPress', 'Elementor', 'WooCommerce', 'Shopify', 'Shopify Liquid', 'Webflow', 'Wix', 'MongoDB', 'SQL', 'APIs', 'Git', 'Testing', 'Playwright', 'Postman', 'Hosting and servers', 'AWS', 'Docker', 'SEO', 'Copywriting'];

router.get('/', route(async (req) => {
  const manages = runsProjects(req.user);
  const owner = req.companyOwnerId;
  const known = await DeveloperSkill.find({ owner }).distinct('name');
  const names = [...new Set([...COMMON, ...known])].sort((a, b) => a.localeCompare(b));
  if (!manages) return { manages, names, skills: await DeveloperSkill.find({ owner, employee: req.user.employee }).populate('confirmedBy', 'name').sort('-level name').lean() };
  const people = await developersOf(req, await myProjects(req));
  const skills = await DeveloperSkill.find({ owner, employee: { $in: people.map((p) => p._id) } }).sort('name').lean();
  // Nobody confirms their own skills.
  return { manages, names, people: people.map((p) => ({ ...p, canConfirm: !same(p._id, req.user.employee), skills: skills.filter((s) => same(s.employee, p._id)) })) };
}));

const readLevel = (value) => {
  if (![0, 1, 2, 3].includes(Number(value)) || value === '' || value === null) throw fail(400, 'Choose a level.');
  return Number(value);
};
const ownOnly = (req) => {
  if (runsProjects(req.user) || !req.user.employee) throw fail(403, 'Developers write down their own skills.');
};

// Adds a skill, or changes its level. A new level has to be confirmed again.
router.put('/mine', route(async (req) => {
  ownOnly(req);
  const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 60) throw fail(400, 'Name the skill, in at most 60 characters.');
  const level = readLevel(req.body.level);
  const mine = { owner: req.companyOwnerId, employee: req.user.employee, key: name.toLowerCase() };
  const existing = await DeveloperSkill.findOne(mine);
  const skill = existing || new DeveloperSkill({ ...mine, name });
  if (skill.level !== level) skill.set({ level, confirmed: null, confirmedBy: null });
  await skill.save();
  return null;
}));

router.delete('/mine/:id', route(async (req) => {
  ownOnly(req);
  const gone = await DeveloperSkill.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId, employee: req.user.employee });
  if (!gone) throw fail(404, 'Skill not found.');
  return null;
}));

router.post('/:id/confirm', route(async (req) => {
  if (!runsProjects(req.user)) throw fail(403, 'Only managers confirm skills.');
  const skill = await DeveloperSkill.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  const people = await developersOf(req, await myProjects(req));
  if (!skill || !people.some((p) => same(p._id, skill.employee))) throw fail(404, 'Skill not found.');
  if (same(skill.employee, req.user.employee)) throw fail(403, 'Somebody else confirms your skills.');
  skill.set({ confirmed: readLevel(req.body.level), confirmedBy: req.user._id });
  if (skill.confirmed > 0) skill.confirmedOn ||= todayKey();
  await skill.save();
  return null;
}));

module.exports = router;
