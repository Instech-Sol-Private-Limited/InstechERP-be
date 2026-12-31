// What the AI was used for and what it cost, for the page of the Super Admin. Texts are not in here, because they are not kept.
const AiSetting = require('../../models/AiSetting');
const AiUse = require('../../models/AiUse');
const User = require('../../models/User');
const { companyTimeToDate, localClock } = require('../calendar');
const { departmentOf } = require('./ask');

const nextMonth = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); };
const startOf = (month) => companyTimeToDate(`${month}-01T00:00:00`);

async function usageOf(owner, month) {
  const thisMonth = localClock().toISOString().slice(0, 7);
  const before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).toISOString().slice(0, 7);
  const [rows, last, first, people, settings] = await Promise.all([
    AiUse.find({ owner, createdAt: { $gte: startOf(month), $lt: startOf(nextMonth(month)) } }).select('-owner').sort('-createdAt').lean(),
    AiUse.aggregate([{ $match: { owner, createdAt: { $gte: startOf(before), $lt: startOf(month) } } }, { $group: { _id: null, cost: { $sum: '$costUSD' }, uses: { $sum: 1 } } }]),
    AiUse.findOne({ owner }).sort('createdAt').select('createdAt').lean(),
    User.find({ $or: [{ _id: owner }, { companyOwner: owner }] }).select('name role status').sort('name').lean(),
    AiSetting.findOne({ owner }).select('blocked').lean(),
  ]);
  const blocked = (settings?.blocked || []).map(String);
  const group = (keyOf) => {
    const groups = new Map();
    rows.forEach((u) => {
      const key = keyOf(u);
      const g = groups.get(key) || { key, uses: 0, cost: 0, good: 0, rated: 0, last: u.createdAt };
      g.uses += 1;
      g.cost += u.costUSD;
      if (u.good !== null) { g.rated += 1; g.good += u.good ? 1 : 0; }
      groups.set(key, g);
    });
    return [...groups.values()].sort((a, b) => b.cost - a.cost);
  };
  const cost = rows.reduce((s, u) => s + u.costUSD, 0);
  const days = Number(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(8, 10));
  const today = Number(localClock().toISOString().slice(8, 10));
  const byDay = Object.fromEntries(group((u) => localClock(u.createdAt).toISOString().slice(0, 10)).map((d) => [d.key, d]));
  const byPerson = Object.fromEntries(group((u) => String(u.user || '')).map((p) => [p.key, p]));
  const nameOf = Object.fromEntries(people.map((p) => [String(p._id), p.name]));
  return {
    month, thisMonth, first: first ? localClock(first.createdAt).toISOString().slice(0, 7) : thisMonth,
    cost, uses: rows.length, before: { cost: last[0]?.cost || 0, uses: last[0]?.uses || 0 },
    // At this pace. In the first days of a month that would say very little.
    expected: month === thisMonth && today >= 5 ? (cost / today) * days : null,
    days: Array.from({ length: month === thisMonth ? today : days }, (_, i) => { const day = `${month}-${String(i + 1).padStart(2, '0')}`; return { day, cost: byDay[day]?.cost || 0, uses: byDay[day]?.uses || 0 }; }),
    features: group((u) => u.feature), departments: group((u) => departmentOf(u.page)), models: group((u) => u.model),
    people: [
      ...people.filter((p) => p.status !== 'disabled' || byPerson[p._id]).map((p) => ({ _id: p._id, name: p.name, role: p.role, uses: 0, cost: 0, good: 0, rated: 0, last: null, ...byPerson[p._id], blocked: blocked.includes(String(p._id)) })),
      ...(byPerson[''] ? [{ ...byPerson[''], _id: null, name: 'The ERP itself', role: '' }] : []),
    ].sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name)),
    latest: rows.slice(0, 15).map((u) => ({ _id: u._id, at: u.createdAt, name: u.user ? nameOf[u.user] || 'Somebody who left' : 'The ERP itself', feature: u.feature, action: u.action, department: departmentOf(u.page), cost: u.costUSD, good: u.good })),
  };
}

module.exports = { usageOf };
