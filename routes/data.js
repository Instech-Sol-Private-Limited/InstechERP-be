// Import and export of every list. Nothing leaves or comes in without the Operations Manager or the Super Admin.
const express = require('express');
const { protect, restrictTo } = require('../middleware/auth');
const { finalSay, route } = require('../utils/hr/access');
const { STAFF_ROLES, hasFullAccess } = require('../utils/roles');
const readJson = require('../utils/security/json');
const { askExport, askImport, askPage, check, decide, download, listRequests, preview, takeBack } = require('../utils/data/requests');
const { SETS, canBring, canSee, columnsFor } = require('../utils/data/sets');

const router = express.Router();
router.use(protect, restrictTo('superadmin', ...STAFF_ROLES, 'bd'), readJson({ limit: '8mb' }));

const describe = (set, user) => {
  const bring = canBring(set, user);
  return {
    key: set.key, label: set.label, group: set.group, about: set.about || '', days: !!set.days, canImport: bring,
    why: bring ? '' : set.why || (set.bring ? 'Your login can export this list, but not import into it.' : ''),
    columns: columnsFor(set, user).map((c) => ({ label: c.label, kind: c.kind, choices: c.choices.filter(Boolean), required: c.required, read: c.read, only: c.only, lines: c.lines, parts: (c.fields || []).map((f) => f.path) })),
  };
};

router.get('/', route(async (req) => ({ direct: hasFullAccess(req.user), sets: SETS.filter((s) => canSee(s, req.user)).map((s) => describe(s, req.user)) })));
router.get('/requests', route(listRequests));
router.post('/exports', route((req) => askExport(req, req.body), 201));
router.post('/pages', route((req) => askPage(req, req.body), 201));
router.post('/check', route((req) => check(req, req.body)));
router.post('/imports', route((req) => askImport(req, req.body), 201));
router.get('/requests/:id', finalSay, route((req) => preview(req, req.params.id)));
router.patch('/requests/:id', finalSay, route((req) => decide(req, req.params.id, req.body)));
router.delete('/requests/:id', route((req) => takeBack(req, req.params.id)));
router.get('/requests/:id/file', route((req) => download(req, req.params.id)));

module.exports = router;
