// The bills and invoices the ERP makes again by itself. One starts from a bill or an invoice (`repeats` in its form).
const express = require('express');
const Repeat = require('../../models/Repeat');
const { protect } = require('../../middleware/auth');
const { accountsOnly, fail, route } = require('../../utils/accounts/access');
const { reschedule } = require('../../utils/accounts/repeats');
const { addMonths, isDateKey, todayKey } = require('../../utils/calendar');

const router = express.Router();
router.use(protect, accountsOnly);

const find = async (req) => {
  const repeat = await Repeat.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!repeat) throw fail(404, 'This does not repeat any more.');
  return repeat;
};

router.get('/:kind', route(async (req) => {
  if (!Repeat.KINDS.includes(req.params.kind)) throw fail(404, 'Not found.');
  const rows = await Repeat.find({ owner: req.companyOwnerId, kind: req.params.kind }).select('-last.payDays').sort('paused nextOn').lean();
  return rows.map(({ last, turn, startOn, ...r }) => ({ ...r, currency: last.currency, amount: r.kind === 'bill' ? last.amount : last.total }));
}));

router.patch('/:id', route(async (req) => {
  const repeat = await find(req);
  const today = todayKey();
  if (req.body.nextOn !== undefined || req.body.everyMonths !== undefined) {
    const nextOn = req.body.nextOn ?? repeat.nextOn;
    if (!isDateKey(nextOn) || nextOn < today) throw fail(400, 'Choose a day from today on.');
    reschedule(repeat, { nextOn, everyMonths: Number(req.body.everyMonths ?? repeat.everyMonths) });
  }
  if (typeof req.body.paused === 'boolean') {
    repeat.set({ paused: req.body.paused, stopped: '' });
    // What fell in the pause is not made afterwards.
    while (!repeat.paused && repeat.nextOn < today) repeat.set({ turn: repeat.turn + 1, nextOn: addMonths(repeat.startOn, (repeat.turn + 1) * repeat.everyMonths) });
  }
  await repeat.save();
  return null;
}));

router.delete('/:id', route(async (req) => {
  await (await find(req)).deleteOne();
  return null;
}));

module.exports = router;
