// Where Hikvision terminals post their events. The key in the address identifies the device.
const crypto = require('crypto');
const express = require('express');
const AttendanceDevice = require('../models/AttendanceDevice');
const Employee = require('../models/Employee');
const Punch = require('../models/Punch');
const { recordPunches } = require('../utils/punches');
const { parseMessage, punchFrom, punchFromRecord } = require('../utils/hikvision');

const router = express.Router();
const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

const findDevice = async (req, res, next) => {
  try {
    req.device = await AttendanceDevice.findOne({ keyHash: hashKey(req.params.key) }).lean();
    if (!req.device) return res.status(404).json({ success: false, message: 'Unknown device.' });
    if (req.device.active === false) return res.status(403).json({ success: false, message: 'This device is turned off in the ERP.' });
    next();
  } catch (err) { next(err); }
};

// The sync program (attendance-sync.mjs in the frontend) runs on the device's network. It reads the
// records stored on the device and brings them here, because the server cannot reach the device.
router.get('/:key/sync', findDevice, (req, res) => {
  const { name, syncedUntil } = req.device;
  // A day of overlap covers scans that were still on their way.
  res.json({ success: true, data: { name, from: syncedUntil ? new Date(syncedUntil.getTime() - DAY) : null } });
});

const MAX_RECORDS = 500;
router.post('/:key/sync', findDevice, express.json({ limit: '1mb' }), async (req, res, next) => {
  try {
    const { device } = req;
    const { records = [], syncedUntil } = req.body || {};
    if (!Array.isArray(records) || records.length > MAX_RECORDS) return res.status(400).json({ success: false, message: `Send at most ${MAX_RECORDS} records at a time.` });
    const now = new Date();
    const punches = records.map(punchFromRecord).filter((p) => p && p.time - now <= DAY);
    let added = 0;
    if (punches.length) {
      const result = await Punch.bulkWrite(punches.map((p) => ({
        updateOne: { filter: { owner: device.owner, personId: p.personId, time: p.time }, update: { $setOnInsert: { device: device._id, personName: p.personName } }, upsert: true },
      })), { ordered: false });
      added = result.upsertedCount;
      const byPerson = new Map();
      punches.forEach((p) => byPerson.set(p.personId, [...(byPerson.get(p.personId) || []), p.time.getTime()]));
      const employees = await Employee.find({ owner: device.owner, deviceUserId: { $in: [...byPerson.keys()] } }).lean();
      for (const employee of employees) {
        const times = byPerson.get(employee.deviceUserId);
        await recordPunches(employee, new Date(Math.min(...times)), new Date(Math.max(...times)));
      }
    }
    const update = { lastSeenAt: now };
    const latest = Math.max(device.lastPunchAt?.getTime() || 0, ...punches.map((p) => p.time.getTime()));
    if (latest) update.lastPunchAt = new Date(latest);
    const until = new Date(syncedUntil || NaN);
    if (!Number.isNaN(until.getTime())) update.syncedUntil = until < now ? until : now;
    await AttendanceDevice.updateOne({ _id: device._id }, update);
    res.json({ success: true, data: { scans: punches.length, added } });
  } catch (err) { next(err); }
});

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
