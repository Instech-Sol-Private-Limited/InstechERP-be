// Everyone's own messages, behind the bell.
const express = require('express');
const Notification = require('../models/Notification');
const { protect } = require('../middleware/auth');

const router = express.Router();
router.use(protect);

router.get('/', async (req, res, next) => {
  try {
    const mine = { owner: req.companyOwnerId, user: req.user._id };
    const [items, unread] = await Promise.all([
      Notification.find(mine).select('title message link readAt createdAt').sort('-createdAt').limit(30).lean(),
      Notification.countDocuments({ ...mine, readAt: null }),
    ]);
    res.json({ success: true, data: { items, unread } });
  } catch (err) { next(err); }
});

// Marks the given one as read, or all of them.
router.post('/read', async (req, res, next) => {
  try {
    const filter = { user: req.user._id, readAt: null };
    if (req.body.id) filter._id = String(req.body.id);
    await Notification.updateMany(filter, { $set: { readAt: new Date() } });
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
