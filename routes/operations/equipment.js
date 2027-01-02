// The company's equipment: what there is, who has it, repairs and service.
const express = require('express');
const Employee = require('../../models/Employee');
const EmployeeAsset = require('../../models/EmployeeAsset');
const Equipment = require('../../models/Equipment');
const { protect } = require('../../middleware/auth');
const { isDateKey, todayKey } = require('../../utils/calendar');
const { fail, operationsOnly, pick, route } = require('../../utils/operations/access');
const { equipmentOf, giveOut, inRepair, nextService, takeBack } = require('../../utils/operations/equipment');

const router = express.Router();
router.use(protect, operationsOnly);

const FIELDS = ['name', 'kind', 'tag', 'place', 'boughtOn', 'warrantyUntil', 'serviceOn', 'serviceMonths', 'note'];
const DAYS = ['boughtOn', 'warrantyUntil', 'serviceOn'];
const read = (body) => {
  const data = pick(body, FIELDS);
  for (const key of DAYS) if (data[key] === '') data[key] = null;
  return data;
};
const free = async (owner, tag, _id) => {
  if (tag && (await Equipment.exists({ owner, tag, goneOn: null, _id: { $ne: _id } }))) throw fail(409, 'Something with this serial number is on the list already.');
};
const dayOf = (value) => {
  const day = value || todayKey();
  if (!isDateKey(day) || day > todayKey()) throw fail(400, 'Choose a day up to today.');
  return day;
};
const find = async (req) => {
  const item = await Equipment.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!item) throw fail(404, 'This is not on the list any more.');
  return item;
};
const held = (item) => EmployeeAsset.findOne({ equipment: item._id, returnedOn: null });

router.get('/', route(async (req) => {
  const [items, people] = await Promise.all([equipmentOf(req.companyOwnerId), Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName department').sort('employeeName').lean()]);
  return { items, people };
}));

router.post('/', route(async (req) => {
  const item = new Equipment({ ...read(req.body), owner: req.companyOwnerId });
  await item.validate();
  await free(req.companyOwnerId, item.tag, item._id);
  await item.save();
  if (req.body.employee) await giveOut(req.companyOwnerId, { equipment: item._id, employee: req.body.employee }).catch(async (err) => { await item.deleteOne(); throw err; });
  return { _id: item._id };
}, 201));

router.patch('/:id', route(async (req) => {
  const item = await find(req);
  item.set(read(req.body));
  await free(req.companyOwnerId, item.tag, item._id);
  await item.save();
  // Whoever has it reads the same name in their account.
  await EmployeeAsset.updateMany({ equipment: item._id, returnedOn: null }, { $set: { name: item.name, tag: item.tag } });
  return null;
}));

router.delete('/:id', route(async (req) => {
  const item = await find(req);
  if (await EmployeeAsset.exists({ equipment: item._id })) throw fail(409, 'Somebody has or had this. Take it off the list as sold, broken or lost instead.');
  await item.deleteOne();
  return null;
}));

router.post('/:id/give', route(async (req) => {
  await giveOut(req.companyOwnerId, { ...pick(req.body, ['employee', 'givenOn', 'note']), equipment: (await find(req))._id });
  return null;
}, 201));

router.post('/:id/back', route(async (req) => {
  const handout = await held(await find(req));
  if (!handout) throw fail(409, 'Nobody has this at the moment.');
  await takeBack(handout, req.user);
  return null;
}));

// Whoever has it keeps it on their name while it is repaired.
router.post('/:id/repair', route(async (req) => {
  const item = await find(req);
  if (item.goneOn) throw fail(409, 'The company does not have this any more.');
  if (inRepair(item)) throw fail(409, 'It is being repaired already.');
  item.repairs.push({ ...pick(req.body, ['problem', 'where']), sentOn: dayOf(req.body.sentOn) });
  await item.save();
  return null;
}));

router.post('/:id/repaired', route(async (req) => {
  const item = await find(req);
  const repair = item.repairs.find((r) => !r.backOn);
  if (!repair) throw fail(409, 'It is not being repaired.');
  const backOn = dayOf(req.body.backOn);
  if (backOn < repair.sentOn) throw fail(400, 'It cannot come back before it was sent.');
  repair.set({ backOn, result: req.body.result || '' });
  await item.save();
  return null;
}));

router.post('/:id/serviced', route(async (req) => {
  const item = await find(req);
  const day = dayOf(req.body.day);
  item.set({ serviceOn: nextService(item, day) });
  await item.save();
  return null;
}));

router.post('/:id/gone', route(async (req) => {
  const item = await find(req);
  if (item.goneOn) throw fail(409, 'This is off the list already.');
  if (!Equipment.GONE.includes(req.body.why)) throw fail(400, 'Choose what happened to it.');
  const goneOn = dayOf(req.body.day);
  const handout = await held(item);
  item.set({ goneOn, goneWhy: req.body.why, serviceOn: null, note: req.body.note ?? item.note });
  await item.save();
  if (handout) await takeBack(handout, req.user);
  return null;
}));

router.post('/:id/here', route(async (req) => {
  const item = await find(req);
  if (!item.goneOn) throw fail(409, 'This is on the list already.');
  await free(req.companyOwnerId, item.tag, item._id);
  item.set({ goneOn: null, goneWhy: '' });
  await item.save();
  return null;
}));

module.exports = router;
