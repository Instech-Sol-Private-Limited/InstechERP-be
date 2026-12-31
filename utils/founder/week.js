// What happened in the last seven days, next to the seven before.
const Employee = require('../../models/Employee');
const Lead = require('../../models/Lead');
const LeaveRequest = require('../../models/LeaveRequest');
const Payment = require('../../models/Payment');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const { paymentNet } = require('../accounts/ledger');
const { addDays, companyTimeToDate, todayKey } = require('../calendar');
const { convert, getCurrencySetting } = require('../currency');
const { companyMembers } = require('../projects/access');

async function weekOf(owner) {
  const today = todayKey();
  const [now, before] = [addDays(today, -6), addDays(today, -13)];
  const [rate, members] = await Promise.all([getCurrencySetting(owner).then((s) => s.usdToPkrRate), companyMembers(owner)]);
  const [payments, leads, plans, tasks, away, people] = await Promise.all([
    Payment.find({ user: { $in: members }, status: 'received', date: { $gte: new Date(before), $lte: new Date(`${today}T23:59:59.999Z`) } }).select('date amount feeAmount taxAmount netAmount currency').lean(),
    Lead.find({ owner, $or: [{ repliedOn: { $gte: before, $lte: today } }, { status: 'won', closedOn: { $gte: before, $lte: today } }] }).select('repliedOn status closedOn').lean(),
    ProjectPlan.find({ owner, $or: [{ deliveredOn: { $gte: before } }, { 'milestones.doneOn': { $gte: before } }] }).select('deliveredOn milestones.doneOn').lean(),
    ProjectTask.find({ owner, status: 'done', doneAt: { $gte: companyTimeToDate(`${before}T00:00:00`) } }).select('doneAt').lean(),
    LeaveRequest.find({ owner, status: 'approved', startDate: { $lte: today }, endDate: { $gte: today } }).populate('employee', 'employeeName status').lean(),
    Employee.countDocuments({ owner, status: 'active' }),
  ]);
  // [this week, the week before]
  const split = (days, of = () => 1) => [0, 1].map((i) => days.filter(({ day }) => day && (i ? day >= before && day < now : day >= now && day <= today)).reduce((s, x) => s + of(x), 0));
  const row = (key, label, unit, href, [value, earlier]) => ({ key, label, unit, href, value: Math.round(value), before: Math.round(earlier) });
  return {
    from: now, to: today, people,
    rows: [
      row('income', 'Money received', 'PKR', '/dashboard/reports', split(payments.map((p) => ({ ...p, day: p.date.toISOString().slice(0, 10) })), (p) => convert(paymentNet(p), p.currency || 'USD', 'PKR', rate))),
      row('answers', 'New clients who answered', '', '/bd?tab=leads', split(leads.map((l) => ({ day: l.repliedOn })))),
      row('won', 'Clients won', '', '/bd?tab=leads', split(leads.filter((l) => l.status === 'won').map((l) => ({ day: l.closedOn })))),
      row('milestones', 'Milestones reached', '', '/delivery?tab=milestones', split(plans.flatMap((p) => p.milestones.map((m) => ({ day: m.doneOn }))))),
      row('delivered', 'Projects delivered', '', '/dashboard/projects', split(plans.map((p) => ({ day: p.deliveredOn })))),
      row('tasks', 'Tasks finished', '', '/delivery?tab=projects', split(tasks.map((t) => ({ day: todayKey(t.doneAt) })))),
    ],
    away: [...new Set(away.filter((l) => l.employee?.status === 'active').map((l) => l.employee.employeeName))].sort(),
  };
}

module.exports = { weekOf };
