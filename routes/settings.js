const express = require('express');
const { body, validationResult } = require('express-validator');
const CurrencySetting = require('../models/CurrencySetting');
const { protect, restrictTo } = require('../middleware/auth');
const { getCurrencySetting } = require('../utils/currency');

const router = express.Router();
router.use(protect);

router.get('/currency', restrictTo('superadmin', 'admin', 'hr', 'project_manager', 'accountant'), async (req, res, next) => {
  try {
    const setting = await getCurrencySetting(req.companyOwnerId);
    res.json({ success: true, data: setting });
  } catch (err) { next(err); }
});

router.patch('/currency', restrictTo('superadmin'), [
  body('usdToPkrRate').isFloat({ min: 1 }).withMessage('USD to PKR rate must be greater than 0'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const setting = await CurrencySetting.findOneAndUpdate(
      { owner: req.companyOwnerId },
      { usdToPkrRate: Number(req.body.usdToPkrRate), updatedBy: req.user._id },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, data: setting });
  } catch (err) { next(err); }
});

module.exports = router;
