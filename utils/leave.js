// How many days of leave a year people get, and how many they have left. HR sets the days; a type without a number
// has no balance. Leave counts in the year it starts in.
const AccountsSetting = require('../models/AccountsSetting');
const LeaveRequest = require('../models/LeaveRequest');
const { todayKey } = require('./calendar');
const { officeFor } = require('./officeLocation');

const TYPES = ['annual', 'sick', 'casual'];

// { annual: 14, sick: 10, casual: null }. Until HR sets them, the annual leave that Accounts uses for final settlements counts.
async function allowanceFor(owner) {
  const [setting, accounts] = await Promise.all([officeFor(owner), AccountsSetting.findOne({ owner }).select('leaveDays').lean()]);
  const saved = Object.fromEntries(TYPES.map((t) => [t, setting.leave?.[t] ?? null]));
  if (TYPES.every((t) => saved[t] === null) && accounts?.leaveDays > 0) saved.annual = accounts.leaveDays;
  return saved;
}

// For each employee: { [type]: { allowed, taken, waiting, left } }, only for the types that have a number.
async function leaveBalances(owner, employees, { year = todayKey().slice(0, 4), allowance } = {}) {
  const days = allowance || (await allowanceFor(owner));
  const types = TYPES.filter((t) => days[t] !== null);
  const sums = types.length && employees.length
    ? await LeaveRequest.aggregate([
      { $match: { owner, employee: { $in: employees }, type: { $in: types }, status: { $in: ['approved', 'pending'] }, startDate: { $gte: `${year}-01-01`, $lte: `${year}-12-31` } } },
      { $group: { _id: { employee: '$employee', type: '$type', status: '$status' }, days: { $sum: '$days' } } },
    ])
    : [];
  const sum = (employee, type, status) => sums.find((s) => String(s._id.employee) === String(employee) && s._id.type === type && s._id.status === status)?.days || 0;
  return new Map(employees.map((e) => [String(e), Object.fromEntries(types.map((t) => {
    const taken = sum(e, t, 'approved');
    return [t, { allowed: days[t], taken, waiting: sum(e, t, 'pending'), left: days[t] - taken }];
  }))]));
}

// Adds to each open leave request what that person has left of this kind, for whoever answers it.
async function withBalance(owner, leaves) {
  const open = leaves.filter((l) => l.status === 'pending' && l.employee);
  const idOf = (l) => l.employee._id || l.employee;
  const allowance = open.length ? await allowanceFor(owner) : null;
  const byYear = new Map();
  for (const year of new Set(open.map((l) => l.startDate.slice(0, 4)))) {
    byYear.set(year, await leaveBalances(owner, [...new Map(open.map((l) => [String(idOf(l)), idOf(l)])).values()], { year, allowance }));
  }
  return leaves.map((l) => (open.includes(l) ? { ...l, balance: byYear.get(l.startDate.slice(0, 4)).get(String(idOf(l)))[l.type] || null } : l));
}

module.exports = { TYPES, allowanceFor, leaveBalances, withBalance };
