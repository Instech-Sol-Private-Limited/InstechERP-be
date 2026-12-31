// Hourly clients pay by the week. Last week's logged hours are offered as a payment, so nobody has to count them.
const PaymentStage = require('../../models/PaymentStage');
const TimeLog = require('../../models/TimeLog');
const { addDays, todayKey } = require('../calendar');
const { COUNTED } = require('../projects/metrics');

// Monday to Sunday, as Upwork counts them.
function lastWeek() {
  const today = todayKey();
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) - 7);
  return { from: monday, to: addDays(monday, 6) };
}

async function weeksToAdd(projects) {
  const ids = projects.filter((p) => p.type === 'hourly').map((p) => p._id);
  if (!ids.length) return [];
  const { from, to } = lastWeek();
  const [logs, added] = await Promise.all([
    TimeLog.find({ project: { $in: ids }, status: COUNTED, date: { $gte: new Date(`${addDays(from, -1)}T00:00:00Z`), $lt: new Date(`${addDays(to, 2)}T00:00:00Z`) } }).select('project hours date').lean(),
    PaymentStage.find({ project: { $in: ids }, week: from }).distinct('project'),
  ]);
  return projects.flatMap((project) => {
    if (added.some((id) => String(id) === String(project._id))) return [];
    const own = logs.filter((l) => String(l.project) === String(project._id) && todayKey(l.date) >= from && todayKey(l.date) <= to);
    const hours = Math.round(own.reduce((s, l) => s + l.hours, 0) * 100) / 100;
    return hours > 0 ? [{ project, from, to, hours, amount: Math.round(hours * (project.hourlyRate || 0) * 100) / 100 }] : [];
  });
}

module.exports = { weeksToAdd };
