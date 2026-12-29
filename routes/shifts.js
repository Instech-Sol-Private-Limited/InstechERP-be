const express = require('express');
const Employee = require('../models/Employee');
const Shift = require('../models/Shift');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');

const router = express.Router();
router.use(protect, restrictTo('superadmin', 'admin', 'hr'), requirePermission('employees'));

const FIELDS = ['name', 'startTime', 'endTime', 'workingDays', 'graceMinutes'];
const pick = (body) => Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
const makeDefault = (shift) => Shift.updateMany({ owner: shift.owner, _id: { $ne: shift._id } }, { isDefault: false });

router.get('/', async (req, res, next) => {
  try {
    const shifts = await Shift.find({ owner: req.companyOwnerId }).sort('startTime name').lean();
    res.json({ success: true, data: shifts });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const first = !(await Shift.exists({ owner: req.companyOwnerId }));
    const shift = await Shift.create({ ...pick(req.body), owner: req.companyOwnerId, isDefault: first || req.body.isDefault === true });
    if (shift.isDefault) await makeDefault(shift);
    res.status(201).json({ success: true, data: shift });
  } catch (err) { next(err); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const shift = await Shift.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found.' });
    if (req.body.isDefault === false && shift.isDefault) return res.status(400).json({ success: false, message: 'Make another shift the default instead.' });
    shift.set(pick(req.body));
    if (req.body.isDefault === true) shift.isDefault = true;
    await shift.save();
    if (shift.isDefault) await makeDefault(shift);
    res.json({ success: true, data: shift });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const shift = await Shift.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found.' });
    if (shift.isDefault && await Shift.exists({ owner: req.companyOwnerId, _id: { $ne: shift._id } })) {
      return res.status(409).json({ success: false, message: 'Make another shift the default before deleting this one.' });
    }
    await Employee.updateMany({ owner: req.companyOwnerId, shift: shift._id }, { shift: null });
    await Shift.deleteOne({ _id: shift._id });
    res.json({ success: true, message: 'Shift deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
