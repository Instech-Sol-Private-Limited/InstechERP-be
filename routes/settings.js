const express = require('express');
const { body, validationResult } = require('express-validator');
const CurrencySetting = require('../models/CurrencySetting');
const { protect, restrictTo } = require('../middleware/auth');
const { getCurrencySetting } = require('../utils/currency');
const ApprovalFlow = require('../models/ApprovalFlow');
const { flowFor } = require('../utils/approvals');
const { KINDS, allowedStages } = require('../utils/approvalStages');

const router = express.Router();
router.use(protect);

router.get('/currency', restrictTo('superadmin', 'admin', 'hr', 'project_manager', 'accountant', 'bd_manager'), async (req, res, next) => {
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

router.get('/approvals', restrictTo('superadmin'), async (req, res, next) => {
  try {
    res.json({ success: true, data: await flowFor(req.companyOwnerId) });
  } catch (err) { next(err); }
});

router.patch('/approvals', restrictTo('superadmin'), async (req, res, next) => {
  try {
    const flow = (await ApprovalFlow.findOne({ owner: req.companyOwnerId })) || new ApprovalFlow({ owner: req.companyOwnerId });
    for (const kind of KINDS) {
      const wanted = req.body[kind];
      if (wanted === undefined) continue;
      if (!Array.isArray(wanted) || !wanted.length || wanted.some((s) => !allowedStages(kind).includes(s))) return res.status(400).json({ success: false, message: 'Choose at least one approval step.' });
      flow[kind] = allowedStages(kind).filter((s) => wanted.includes(s));
    }
    flow.updatedBy = req.user._id;
    await flow.save();
    res.json({ success: true, data: await flowFor(req.companyOwnerId) });
  } catch (err) { next(err); }
});

module.exports = router;
