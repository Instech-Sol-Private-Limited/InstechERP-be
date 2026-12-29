// Where Hikvision terminals post their events. The key in the address identifies the device.
const crypto = require('crypto');
const express = require('express');
const AttendanceDevice = require('../models/AttendanceDevice');
const Employee = require('../models/Employee');
const Punch = require('../models/Punch');
const { recordPunches } = require('../utils/punches');
const { parseMessage, punchFrom } = require('../utils/hikvision');

const router = express.Router();
const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

const findDevice = async (req, res, next) => {
  try {
    req.device = await AttendanceDevice.findOne({ keyHash: hashKey(req.params.key) }).lean();
    if (!req.device) return res.status(404).json({ success: false, message: 'Unknown device.' });
    next();
  } catch (err) { next(err); }
};

// Messages can carry a photo, which is why the limit is high. The photo is not stored.
router.post('/:key', findDevice, express.raw({ type: () => true, limit: '10mb' }), async (req, res, next) => {
  try {
    const { device } = req;
    const now = new Date();
    const seen = (more) => AttendanceDevice.updateOne({ _id: device._id }, { lastSeenAt: now, ...more });
    const message = Buffer.isBuffer(req.body) && parseMessage(req.headers['content-type'], req.body);
    if (!message) {
      await seen();
      return res.status(400).json({ success: false, message: 'Expected a JSON event. Set the device to send JSON.' });
    }
    const punch = punchFrom(message);
    if (!punch || punch.time - now > DAY) { // heartbeats, refused scans, or a device clock set wrong
      await seen();
      return res.json({ success: true });
    }
    // The attendance update runs for a resent punch too, in case it failed the first time.
    await Punch.create({ ...punch, owner: device.owner, device: device._id }).catch((err) => { if (err.code !== 11000) throw err; });
    const employee = await Employee.findOne({ owner: device.owner, deviceUserId: punch.personId }).lean();
    if (employee) await recordPunches(employee, punch.time);
    await seen({ lastPunchAt: punch.time });
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.hashKey = hashKey;
