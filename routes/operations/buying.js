// What was approved and Operations has to buy: order it, wait for it, and put it on the list of equipment.
const express = require('express');
const Equipment = require('../../models/Equipment');
const ExpenseRequest = require('../../models/ExpenseRequest');
const { protect } = require('../../middleware/auth');
const { isDateKey, todayKey } = require('../../utils/calendar');
const { fail, operationsOnly, route } = require('../../utils/operations/access');
const { approvedAt, buyingOf, tellRequester } = require('../../utils/operations/buying');
const { giveOut, kindOf } = require('../../utils/operations/equipment');

const router = express.Router();
router.use(protect, operationsOnly);

router.get('/', route(async (req) => (await buyingOf(req.companyOwnerId, { status: { $in: ['pending', 'approved'] } })).map((r) => ({ ...r, approvedAt: r.status === 'approved' ? approvedAt(r) : null }))));

// Only from the state the page showed, so two people do not order the same thing.
async function move(req, from, changes) {
  const filter = { _id: req.params.id, owner: req.companyOwnerId, status: 'approved', buy: { $ne: null } };
  const request = await ExpenseRequest.findOneAndUpdate({ ...filter, 'buy.state': { $in: from } }, { $set: { ...changes, 'buy.by': req.user._id } }, { new: true, runValidators: true });
  if (!request) throw (await ExpenseRequest.exists(filter)) ? fail(409, 'This has just changed. Refresh and look again.') : fail(404, 'This is not waiting to be bought.');
  return request;
}
const text = (value, max) => String(value || '').trim().slice(0, max);

router.post('/:id/order', route(async (req) => {
  const { orderedOn = todayKey(), expectedOn } = req.body;
  if (!isDateKey(orderedOn) || orderedOn > todayKey()) throw fail(400, 'Choose when it was ordered.');
  if (expectedOn && (!isDateKey(expectedOn) || expectedOn < orderedOn)) throw fail(400, 'It cannot arrive before it is ordered.');
  const request = await move(req, ['open', 'ordered'], { 'buy.state': 'ordered', 'buy.orderedOn': orderedOn, 'buy.expectedOn': expectedOn || null, 'buy.from': text(req.body.from, 120), 'buy.note': text(req.body.note, 300) });
  await tellRequester(request, `Ordered: ${request.title}`, expectedOn ? `It should arrive by ${expectedOn}.` : '');
  return null;
}));

// `items`: what goes on the list of equipment, [{ name, tag, warrantyUntil }]. `give` hands the first one to whoever asked.
router.post('/:id/arrive', route(async (req) => {
  const { arrivedOn = todayKey(), items = [], give } = req.body;
  if (!isDateKey(arrivedOn) || arrivedOn > todayKey()) throw fail(400, 'Choose when it arrived.');
  if (!Array.isArray(items) || items.length > 50) throw fail(400, 'Put at most 50 things on the list at a time.');
  const owner = req.companyOwnerId;
  const things = items.map((i) => new Equipment({ owner, name: i?.name, tag: i?.tag || '', kind: kindOf(String(i?.name || '')), boughtOn: arrivedOn, warrantyUntil: i?.warrantyUntil || null, request: req.params.id }));
  await Promise.all(things.map((t) => t.validate()));
  const tags = things.map((t) => t.tag).filter(Boolean);
  if (new Set(tags).size !== tags.length || (await Equipment.exists({ owner, tag: { $in: tags }, goneOn: null }))) throw fail(409, 'A serial number is on the list already.');
  const request = await move(req, ['open', 'ordered'], { 'buy.state': 'arrived', 'buy.arrivedOn': arrivedOn });
  await Equipment.insertMany(things);
  const given = give && things.length && request.employee ? await giveOut(owner, { equipment: things[0]._id, employee: request.employee }).catch((err) => { if (!err.status) throw err; return null; }) : null;
  await tellRequester(request, `Arrived: ${request.title}`, given ? 'It is on your name now, under My account.' : 'Ask Operations where you can pick it up.');
  return { given: !!given };
}));

router.post('/:id/drop', route(async (req) => {
  const note = text(req.body.note, 300);
  if (!note) throw fail(400, 'Say why, so whoever asked knows.');
  const request = await move(req, ['open', 'ordered'], { 'buy.state': 'dropped', 'buy.note': note });
  await tellRequester(request, `Will not be bought: ${request.title}`, note);
  return null;
}));

module.exports = router;
