// The company's property and what it is still worth.
const CompanyAsset = require('../../models/CompanyAsset');
const Expense = require('../../models/Expense');
const { addMonths, todayKey } = require('../calendar');

// Full months between two days.
const monthsPassed = (from, to) => {
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
  return Math.max(0, addMonths(from, months) > to ? months - 1 : months);
};

// It loses the same amount every month until nothing is left.
const worth = ({ amount, months, boughtOn }, on) => (months ? Math.round(amount * (1 - Math.min(monthsPassed(boughtOn, on) / months, 1))) : amount);

async function assetsOn(owner, on = todayKey()) {
  const list = await CompanyAsset.find({ owner, boughtOn: { $lte: on }, $or: [{ goneOn: null }, { goneOn: { $gt: on } }] }).sort('-boughtOn').lean();
  return list.map((a) => ({ ...a, worth: worth(a, on) }));
}

// Equipment that was bought, but is not on the list of property yet.
async function boughtButMissing(owner) {
  const known = await CompanyAsset.find({ owner, expense: { $ne: null } }).distinct('expense');
  return Expense.find({ owner, category: 'equipment', origin: { $in: ['', null] }, notAsset: { $ne: true }, _id: { $nin: known }, date: { $gte: new Date(addMonths(todayKey(), -36)) } }).select('title vendor amount currency date').sort('-date').limit(100).lean();
}

module.exports = { assetsOn, boughtButMissing, worth };
