const crypto = require('crypto');
const express = require('express');
const AttendanceDevice = require('../models/AttendanceDevice');
const Employee = require('../models/Employee');
const Punch = require('../models/Punch');
const { hashKey } = require('./deviceEvents');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');

const router = express.Router();
router.use(protect, restrictTo('superadmin', 'admin', 'hr'), requirePermission('employees'));

const newKey = () => crypto.randomBytes(24).toString('base64url');
const visible = ({ _id, name, location = '', active = true, lastSeenAt, lastPunchAt, syncedUntil }) => ({ _id, name, location, active, lastSeenAt, lastPunchAt, syncedUntil });

router.get('/', async (req, res, next) => {
  try {
    const devices = await AttendanceDevice.find({ owner: req.companyOwnerId }).sort('name').lean();
    res.json({ success: true, data: devices.map(visible) });
  } catch (err) { next(err); }
});

// People who punched on a device but are not matched to an employee yet.
router.get('/unmatched', async (req, res, next) => {
  try {
    const owner = req.companyOwnerId;
    const [seen, matched] = await Promise.all([Punch.distinct('personId', { owner }), Employee.distinct('deviceUserId', { owner })]);
    const known = new Set(matched);
    const people = await Promise.all(seen.filter((id) => !known.has(id)).map((personId) => Punch.findOne({ owner, personId }).sort('-time').select('personId personName time').lean()));
    res.json({ success: true, data: people.filter(Boolean).map((p) => ({ personId: p.personId, personName: p.personName, lastPunchAt: p.time })) });
  } catch (err) { next(err); }
});

// HR sees the devices and matches people to them. Only the Super Admin and the Operations Manager change the devices.
router.use(restrictTo('superadmin'));

// The key is returned once, here and when it is replaced.
router.post('/', async (req, res, next) => {
  try {
    const key = newKey();
    const device = await AttendanceDevice.create({ owner: req.companyOwnerId, name: req.body.name, location: req.body.location, keyHash: hashKey(key) });
    res.status(201).json({ success: true, data: { ...visible(device), key } });
  } catch (err) { next(err); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const device = await AttendanceDevice.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!device) return res.status(404).json({ success: false, message: 'Device not found.' });
    for (const key of ['name', 'location', 'active']) if (req.body[key] !== undefined) device[key] = req.body[key];
    await device.save();
    res.json({ success: true, data: visible(device) });
  } catch (err) { next(err); }
});

router.post('/:id/key', async (req, res, next) => {
  try {
    const key = newKey();
    const device = await AttendanceDevice.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!device) return res.status(404).json({ success: false, message: 'Device not found.' });
    device.keyHash = hashKey(key);
    await device.save();
    res.json({ success: true, data: { ...visible(device), key } });
  } catch (err) { next(err); }
});

// Punches already received stay, so past attendance does not change.
router.delete('/:id', async (req, res, next) => {
  try {
    const { deletedCount } = await AttendanceDevice.deleteOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!deletedCount) return res.status(404).json({ success: false, message: 'Device not found.' });
    res.json({ success: true, message: 'Device removed.' });
  } catch (err) { next(err); }
});

module.exports = router;
