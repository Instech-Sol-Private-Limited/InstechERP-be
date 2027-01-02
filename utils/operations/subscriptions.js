// What the company pays for again and again: when it renews, until when it can be cancelled, and what it costs a month.
const Employee = require('../../models/Employee');
const Repeat = require('../../models/Repeat');
const Subscription = require('../../models/Subscription');
const { addDays, addMonths, todayKey } = require('../calendar');
const { getCurrencySetting, toPKR } = require('../currency');

// One that renews itself moves on by itself. Counted from the first day, so the 31st stays the end of the month.
function nextRenewal({ renewsOn, renewsItself, endedOn }, everyMonths, today) {
  if (endedOn || !renewsItself) return renewsOn;
  let next = renewsOn;
  for (let turn = 1; next < today; turn += 1) next = addMonths(renewsOn, turn * everyMonths);
  return next;
}

async function subscriptionsOf(owner, filter = {}) {
  const today = todayKey();
  const [rows, { usdToPkrRate }] = await Promise.all([
    Subscription.find({ owner, ...filter }).populate('responsible', 'name').populate('people', 'employeeName department status lastWorkingDay').sort('name').lean(),
    getCurrencySetting(owner),
  ]);
  const repeats = await Repeat.find({ _id: { $in: rows.map((r) => r.repeat).filter(Boolean) }, owner }).lean();
  return rows.map((row) => {
    const bill = repeats.find((r) => String(r._id) === String(row.repeat));
    const s = { ...row, repeat: bill?._id || null, ...(bill && { amount: bill.last.amount, currency: bill.last.currency, everyMonths: bill.everyMonths }) };
    const next = nextRenewal(s, s.everyMonths, today);
    const people = s.people.filter(Boolean);
    return {
      ...s, people, next, decideBy: addDays(next, -s.noticeDays), ended: !!s.endedOn && s.endedOn <= today, over: !s.endedOn && next < today,
      monthly: Math.round(toPKR(s.amount, s.currency, usdToPkrRate) / s.everyMonths), left: people.filter((p) => p.status !== 'active'), free: s.seats ? Math.max(s.seats - people.length, 0) : 0,
    };
  });
}

// What somebody can still open, for the day they leave.
async function accessOf(owner, employees) {
  const rows = await Subscription.find({ owner, people: { $in: employees }, $or: [{ endedOn: null }, { endedOn: { $gt: todayKey() } }] }).select('name people').sort('name').lean();
  return (employee) => rows.filter((r) => r.people.some((p) => String(p) === String(employee))).map((r) => ({ _id: r._id, name: r.name }));
}

const isEmployee = (owner, ids) => Employee.find({ owner, _id: { $in: ids } }).distinct('_id');

module.exports = { accessOf, isEmployee, nextRenewal, subscriptionsOf };
