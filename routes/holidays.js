const express = require('express');
const Holiday = require('../models/Holiday');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');

const router = express.Router();
router.use(protect, restrictTo('superadmin', 'admin', 'hr'), requirePermission('employees'));

const FIELDS = ['name', 'startDate', 'endDate', 'confirmed'];
const pick = (body) => Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
const mine = (req) => ({ _id: req.params.id, owner: req.companyOwnerId });
const missing = (res) => res.status(404).json({ success: false, message: 'Holiday not found.' });

router.get('/', async (req, res, next) => {
  try {
    const filter = { owner: req.companyOwnerId };
    if (/^\d{4}$/.test(req.query.year || '')) Object.assign(filter, { startDate: { $lte: `${req.query.year}-12-31` }, endDate: { $gte: `${req.query.year}-01-01` } });
    res.json({ success: true, data: await Holiday.find(filter).sort('startDate').lean() });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    res.status(201).json({ success: true, data: await Holiday.create({ ...pick(req.body), owner: req.companyOwnerId }) });
  } catch (err) { next(err); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const holiday = await Holiday.findOne(mine(req));
    if (!holiday) return missing(res);
    await holiday.set(pick(req.body)).save();
    res.json({ success: true, data: holiday });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const { deletedCount } = await Holiday.deleteOne(mine(req));
    if (!deletedCount) return missing(res);
    res.json({ success: true, message: 'Holiday deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
