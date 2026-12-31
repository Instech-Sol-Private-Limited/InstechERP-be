// Which clients the income comes from, and which projects earn more than they cost. All amounts are in PKR.
const Employee = require('../../models/Employee');
const Payment = require('../../models/Payment');
const ProjectAssignment = require('../../models/ProjectAssignment');
const TimeLog = require('../../models/TimeLog');
const { monthResult } = require('../accounts/closing');
const { paymentNet } = require('../accounts/ledger');
const { previousMonths } = require('../accounts/metrics');
const { addMonths, todayKey } = require('../calendar');
const { convert, getCurrencySetting } = require('../currency');
const { COUNTED } = require('../projects/metrics');
const { shiftFor, shiftLength, workingDaysOf } = require('../shifts');
const { normalMonth } = require('./cash');
const { receivables } = require('./receivables');

const idOf = (x) => String(x?._id || x);
const sum = (list, of) => list.reduce((s, x) => s + of(x), 0);
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);

const ORDER = { loss: 0, ahead: 1, fine: 2, unknown: 3 };

async function monthlyHours(person) {
  const shift = await shiftFor(person);
  return (((shift ? shiftLength(shift) / 60 : 8) * workingDaysOf(shift).length) * 52) / 12;
}

async function clientsAndProjects(owner) {
  const today = todayKey();
  const yearAgo = addMonths(today, -12);
  const rate = (await getCurrencySetting(owner)).usdToPkrRate;
  const pkr = (amount, currency) => convert(amount, currency || 'USD', 'PKR', rate);
  const { rows: due, projects, clientOf } = await receivables(owner, rate);
  const ids = projects.map((p) => p._id);
  const [payments, logs, assigned, results] = await Promise.all([
    Payment.find({ project: { $in: ids }, status: 'received' }).select('project date amount feeAmount taxAmount netAmount currency').lean(),
    TimeLog.aggregate([{ $match: { owner, project: { $in: ids }, status: COUNTED } }, { $group: { _id: { project: '$project', employee: '$employee' }, hours: { $sum: '$hours' }, last: { $max: '$date' } } }]),
    ProjectAssignment.find({ owner, status: 'active' }).distinct('employee'),
    Promise.all(previousMonths(3).map((m) => monthResult(owner, m))),
  ]);
  const dayOf = (date) => new Date(date).toISOString().slice(0, 10);
  const paid = payments.map((p) => ({ project: idOf(p.project), day: dayOf(p.date), amount: pkr(paymentNet(p), p.currency) }));

  // ── Clients, over the last twelve months ──
  const groups = new Map();
  const groupOf = (name) => {
    const key = name.toLowerCase();
    if (!groups.has(key)) groups.set(key, { client: name, income: 0, projects: 0, running: 0, late: 0, coming: 0, lastPaidOn: null });
    return groups.get(key);
  };
  const recent = new Set(paid.filter((p) => p.day >= yearAgo).map((p) => p.project));
  projects.filter((p) => p.status !== 'cancelled' || recent.has(idOf(p))).forEach((p) => {
    const group = groupOf(clientOf(p));
    group.projects += 1;
    group.running += p.status === 'active' ? 1 : 0;
    paid.filter((x) => x.project === idOf(p)).forEach((x) => {
      if (x.day >= yearAgo) group.income += x.amount;
      if (!group.lastPaidOn || x.day > group.lastPaidOn) group.lastPaidOn = x.day;
    });
  });
  due.forEach((r) => { const group = groupOf(r.client); if (r.late) group.late += r.amount; group.coming += r.amount; });
  const income = sum([...groups.values()], (g) => g.income);
  const clients = [...groups.values()]
    .filter((g) => g.income || g.running || g.coming)
    .map((g) => ({ ...g, income: Math.round(g.income), share: share(g.income, income) }))
    .sort((a, b) => b.income - a.income || b.coming - a.coming);

  // ── What an hour costs ──
  // Everything the company spends is carried by the hours of the people who work on projects.
  const workers = new Set([...assigned, ...logs.filter((l) => dayOf(l.last) >= addMonths(today, -3)).map((l) => l._id.employee)].filter(Boolean).map(String));
  const people = await Employee.find({ _id: { $in: [...new Set([...workers, ...logs.map((l) => l._id.employee).filter(Boolean).map(String)])] }, owner }).select('basicSalary shift owner status').lean();
  const hourly = new Map(await Promise.all(people.map(async (p) => [idOf(p), (p.basicSalary || 0) / ((await monthlyHours(p)) || 173)])));
  const normal = await normalMonth(owner, results);
  const working = sum(people.filter((p) => p.status === 'active' && workers.has(idOf(p))), (p) => p.basicSalary || 0);
  const carries = working ? Math.max((normal.salaries + normal.other) / working, 1) : 1;

  const list = projects.filter((p) => p.status === 'active' || recent.has(idOf(p))).map((p) => {
    const mine = logs.filter((l) => idOf(l._id.project) === idOf(p));
    const got = Math.round(sum(paid.filter((x) => x.project === idOf(p)), (x) => x.amount));
    const coming = sum(due.filter((r) => idOf(r.projectId) === idOf(p)), (r) => r.amount);
    const hours = Math.round(sum(mine, (l) => l.hours) * 10) / 10;
    const cost = Math.round(sum(mine, (l) => l.hours * (hourly.get(String(l._id.employee)) || 0)) * carries);
    // While it runs, what the client still pays counts too, and the cost is compared with how far the work is.
    const price = got + coming;
    const known = hours > 0 && cost > 0 && price > 0;
    const used = known ? share(cost, price) : null;
    const done = p.status === 'active' ? p.completionPercent || 0 : 100;
    const state = !known ? 'unknown' : cost > price ? 'loss' : p.status === 'active' && used > done + 15 ? 'ahead' : 'fine';
    return { _id: p._id, project: p.name, client: clientOf(p), status: p.status, received: got, price, hours, cost, used, done, left: known ? price - cost : null, state };
  }).sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.left ?? 0) - (b.left ?? 0) || b.price - a.price);

  const averageHour = working ? Math.round((normal.salaries + normal.other) / (sum(await Promise.all(people.filter((p) => p.status === 'active' && workers.has(idOf(p))).map(monthlyHours)), (n) => n) || 1)) : null;
  return {
    from: yearAgo, income: Math.round(income), clients, projects: list,
    hourCosts: averageHour, extra: Math.round((carries - 1) * 100),
    unnamed: projects.filter((p) => p.status === 'active' && !String(p.clientName || '').trim()).length,
    withoutHours: list.filter((p) => p.status === 'active' && !p.hours).length,
  };
}

module.exports = { clientsAndProjects };
