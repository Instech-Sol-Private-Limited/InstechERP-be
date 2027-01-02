const express = require('express');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');
const { applySetup, planSetup } = require('../utils/attendanceSetup');

const router = express.Router();
router.use(protect, restrictTo('superadmin', 'hr'), requirePermission('employees'));

router.post('/plan', async (req, res, next) => {
  try {
    res.json({ success: true, data: await planSetup(req.companyOwnerId, req.body.file) });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    res.json({ success: true, data: await applySetup(req.companyOwnerId, req.user, req.body.file, req.body.choices) });
  } catch (err) { next(err); }
});

module.exports = router;
