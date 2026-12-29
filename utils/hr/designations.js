const Designation = require('../../models/Designation');
const { DESIGNATIONS } = require('./designationList');

// A company starts with the standard list the first time somebody needs it.
async function designationsOf(owner) {
  const find = () => Designation.find({ owner }).sort('department name').lean();
  const list = await find();
  if (list.length) return list;
  await Designation.init(); // the unique index keeps two requests at once from adding the list twice
  await Designation.insertMany(DESIGNATIONS.map((d) => ({ ...d, owner, key: Designation.keyOf(d.name) })), { ordered: false }).catch((err) => { if (err.code !== 11000) throw err; });
  return find();
}

// The active designation with this name, such as a job title that was typed by hand.
const designationNamed = async (owner, name) => (await designationsOf(owner)).find((d) => d.active && d.key === Designation.keyOf(name)) || null;

module.exports = { designationsOf, designationNamed };
