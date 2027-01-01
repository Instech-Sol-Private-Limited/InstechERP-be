// The old BD sheets: look first, then save. The file is larger than other requests, so it is read here, after the sign-in.
const express = require('express');
const readJson = require('../../utils/security/json');
const { protect } = require('../../middleware/auth');
const { bdPeople, finalSay, route } = require('../../utils/bd/access');
const { check, save } = require('../../utils/bd/importing');

const router = express.Router();
router.use(protect, finalSay, readJson({ limit: '3mb' }));

router.post('/check', route(async (req) => ({ ...(await check(req.companyOwnerId, req.body.file)), people: await bdPeople(req.companyOwnerId) })));
router.post('/', route(async (req) => save(req.companyOwnerId, req.body.file, req.body.people, req.user), 201));

module.exports = router;
