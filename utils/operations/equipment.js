// What the company owns to work with, and who has it. Operations and HR both hand things out through here.
const Employee = require('../../models/Employee');
const EmployeeAsset = require('../../models/EmployeeAsset');
const Equipment = require('../../models/Equipment');
const Journey = require('../../models/Journey');
const { addMonths, isDateKey, todayKey } = require('../calendar');
const { closeIfDone } = require('../hr/journeys');
const { fail } = require('../hr/access');

const KIND_WORDS = [['laptop', /laptop|macbook|notebook/i], ['screen', /screen|monitor|\b(lcd|led)\b/i], ['phone', /phone|mobile|\bsim\b/i], ['card', /\b(cards?|keys?)\b/i], ['network', /router|switch|modem/i], ['printer', /printer|scanner/i], ['power', /\bups\b|inverter|generator|battery/i], ['furniture', /chair|\bdesks?\b|\btables?\b|sofa/i], ['computer', /computer|\bpc\b|desktop/i]];
const kindOf = (name) => KIND_WORDS.find(([, words]) => words.test(name))?.[0] || 'other';
const inRepair = (item) => item.repairs.some((r) => !r.backOn);

// Things that were handed out before there was a list of equipment, or came in with an import, join it here.
async function adoptHandouts(owner) {
  for (const handout of await EmployeeAsset.find({ owner, equipment: null }).sort('givenOn').lean()) {
    // The same serial number is the same thing, given to somebody else later.
    const known = handout.tag && (await Equipment.findOne({ owner, tag: handout.tag, goneOn: null }).lean());
    const free = known && (handout.returnedOn || !(await EmployeeAsset.exists({ equipment: known._id, returnedOn: null })));
    const item = free ? known : await Equipment.create({ owner, name: handout.name, kind: kindOf(handout.name), tag: handout.tag });
    const { modifiedCount } = await EmployeeAsset.updateOne({ _id: handout._id, equipment: null }, { $set: { equipment: item._id } });
    if (!modifiedCount && !free) await Equipment.deleteOne({ _id: item._id }); // somebody else opened the page too
  }
}

async function giveOut(owner, { equipment, employee, givenOn, note = '', name, tag }) {
  const day = givenOn || todayKey();
  if (!isDateKey(day)) throw fail(400, 'Choose a date.');
  if (!(await Employee.exists({ _id: employee, owner, status: 'active' }))) throw fail(404, 'Employee not found.');
  let item = null;
  if (equipment) {
    item = await Equipment.findOne({ _id: equipment, owner }).lean();
    if (!item) throw fail(404, 'This is not on the list any more.');
    if (item.goneOn) throw fail(409, 'The company does not have this any more.');
    if (inRepair(item)) throw fail(409, 'It is being repaired. Mark it as back first.');
  } else if (tag && (await Equipment.exists({ owner, tag: String(tag).trim(), goneOn: null }))) {
    throw fail(409, 'Something with this serial number is on the list already. Choose it from there.');
  }
  const made = !item && (await Equipment.create({ owner, name, tag, kind: kindOf(String(name || '')) }));
  item ||= made;
  try {
    return await EmployeeAsset.create({ owner, employee, equipment: item._id, name: item.name, tag: item.tag, givenOn: day, note });
  } catch (err) {
    if (made) await Equipment.deleteOne({ _id: made._id });
    throw err.code === 11000 ? fail(409, 'Somebody has this already. Take it back first.') : err;
  }
}

async function takeBack(handout, user) {
  handout.returnedOn = todayKey();
  await handout.save();
  const journey = await Journey.findOne({ employee: handout.employee, kind: 'offboarding', status: 'active' });
  if (journey) await closeIfDone(journey, user);
}

// Every thing with its holder and its state: with somebody, spare, in repair or gone.
async function equipmentOf(owner) {
  await adoptHandouts(owner);
  const [items, handouts] = await Promise.all([
    Equipment.find({ owner }).sort('name').lean(),
    EmployeeAsset.find({ owner, equipment: { $ne: null } }).populate('employee', 'employeeName department status').sort('-givenOn -createdAt').lean(),
  ]);
  const byItem = Map.groupBy(handouts, (h) => String(h.equipment));
  return items.map((item) => {
    const history = byItem.get(String(item._id)) || [];
    const now = history.find((h) => !h.returnedOn);
    const state = item.goneOn ? 'gone' : inRepair(item) ? 'repair' : now ? 'given' : 'spare';
    return { ...item, state, holder: now?.employee ? { ...now.employee, since: now.givenOn } : null, handout: now?._id || null, history: history.map(({ _id, employee, givenOn, returnedOn, note }) => ({ _id, name: employee?.employeeName || 'Former employee', givenOn, returnedOn, note })) };
  });
}

// After a service the next one follows by itself.
const nextService = (item, doneOn) => (item.serviceMonths ? addMonths(doneOn, item.serviceMonths) : null);

module.exports = { equipmentOf, giveOut, inRepair, kindOf, nextService, takeBack };
