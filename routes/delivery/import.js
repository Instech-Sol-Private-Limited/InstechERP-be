// Importing projects from a file: look first, then save. Everybody else asks for it under Import and export.
const express = require('express');
const User = require('../../models/User');
const { protect } = require('../../middleware/auth');
const { fail, finalSay, projectFilter, route } = require('../../utils/projects/access');
const { build, checkEntries, fill, save } = require('../../utils/projects/importing');

const router = express.Router();
router.use(protect, finalSay);

router.post('/check', route(async (req) => checkEntries(req.body.projects, await projectFilter(req))));

// Each project comes with `finished` and `manager`, chosen on the page. One that is here already is only completed.
router.post('/', route(async (req) => {
  const { projects } = req.body;
  const answers = await checkEntries(projects, await projectFilter(req));
  const wrong = answers.findIndex((a) => a.problem);
  if (wrong >= 0) throw fail(400, `${projects[wrong]?.name || 'One project'}: ${answers[wrong].problem}`);

  const chosen = [...new Set(projects.map((p) => p.manager).filter(Boolean).map(String))];
  const managers = await User.find({ _id: { $in: chosen }, role: 'project_manager', companyOwner: req.companyOwnerId }).distinct('_id');
  if (managers.length !== chosen.length) throw fail(400, 'Choose a project manager from the list.');

  const added = [];
  const updated = [];
  const skipped = [];
  for (const [i, entry] of projects.entries()) {
    if (answers[i].exists) {
      if (answers[i].adds) {
        const project = await fill(answers[i].project, entry, { owner: req.companyOwnerId, user: req.user._id, manager: entry.manager });
        updated.push({ _id: project._id, name: project.name });
      } else skipped.push(entry.name);
      continue;
    }
    const made = build(entry, { owner: req.companyOwnerId, user: req.user._id, finished: entry.finished === true, manager: entry.manager });
    await save(made);
    added.push({ _id: made.project._id, name: made.project.name });
  }
  return { added, updated, skipped };
}, 201));

module.exports = router;
