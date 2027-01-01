const express = require('express');
const router = express.Router();
const { protect, restrictTo, requirePermission } = require('../middleware/auth');
const Project = require('../models/Project');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const Payroll = require('../models/Payroll');
const PayrollRun = require('../models/PayrollRun');
const TimeLog = require('../models/TimeLog');
const ProjectAssignment = require('../models/ProjectAssignment');
const User = require('../models/User');
const { getCurrencySetting, toPKR, toUSD } = require('../utils/currency');
const { canSeeSalaries, visibleExpenses } = require('../utils/salaryAccess');
const { todayKey } = require('../utils/calendar');
const { FINISHED, keyOf } = require('../utils/projects/progress');
const { rangeFromQuery, groupKey } = require('../utils/reporting');

router.use(protect, restrictTo('superadmin', 'admin', 'accountant'), requirePermission('reports'));

const companyMemberIds = async (req) => {
  const members = await User.find({ $or: [{ _id: req.companyOwnerId }, { companyOwner: req.companyOwnerId }, { createdBy: req.companyOwnerId }] }).select('_id').lean();
  return members.map((m) => m._id);
};

function addBucket(map, key, patch) {
  if (!map[key]) map[key] = { period: key, incomeUSD: 0, incomePKR: 0, expensesUSD: 0, expensesPKR: 0, payrollUSD: 0, payrollPKR: 0, hours: 0, taskUpdates: 0 };
  Object.keys(patch).forEach((k) => { map[key][k] += patch[k]; });
}

router.get('/enterprise', async (req, res, next) => {
  try {
    const { start, end, periodType } = rangeFromQuery(req.query);
    const memberIds = await companyMemberIds(req);
    const salaries = canSeeSalaries(req.user);
    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const projectFilter = { user: { $in: memberIds } };
    if (req.query.platform) projectFilter.platform = req.query.platform;
    if (req.query.projectStatus) projectFilter.status = req.query.projectStatus;
    if (req.query.projectManager) projectFilter.projectManagers = req.query.projectManager;

    const [projects, payments, expenses, payrolls, runs, logs, assignments] = await Promise.all([
      Project.find(projectFilter).populate('projectManagers', 'name email role').lean(),
      Payment.find({ user: { $in: memberIds }, date: { $gte: start, $lt: end }, ...(req.query.paymentStatus ? { status: req.query.paymentStatus } : {}) }).populate('project', 'name platform currency').lean(),
      Expense.find({ owner: req.companyOwnerId, ...visibleExpenses(req.user), date: { $gte: start, $lt: end }, ...(req.query.expenseCategory ? { category: req.query.expenseCategory } : {}), ...(req.query.expenseStatus ? { status: req.query.expenseStatus } : {}) }).lean(),
      !salaries ? [] : Payroll.find({ owner: req.companyOwnerId, ...(req.query.month ? { month: req.query.month } : {}), ...(req.query.payrollStatus ? { status: req.query.payrollStatus } : {}) }).lean(),
      !salaries ? [] : PayrollRun.find({ owner: req.companyOwnerId, createdAt: { $gte: start, $lt: end } }).populate('createdBy', 'name role').populate('reviewedBy', 'name role').sort('-createdAt').lean(),
      TimeLog.find({ owner: req.companyOwnerId, date: { $gte: start, $lt: end } }).populate('project', 'name').populate('employee', 'employeeName department').populate('loggedBy', 'name role').lean(),
      ProjectAssignment.find({ owner: req.companyOwnerId }).populate('project', 'name status platform').populate('employee', 'employeeName designation department status').lean(),
    ]);

    // Totals count money that has moved, like the dashboard. A status filter overrides that.
    const countedPayments = req.query.paymentStatus ? payments : payments.filter((p) => p.status !== 'pending');
    const countedExpenses = req.query.expenseStatus ? expenses : expenses.filter((e) => e.status !== 'pending');
    const countedPayrolls = (req.query.payrollStatus ? payrolls : payrolls.filter((p) => p.status === 'paid')).filter((p) => {
      const d = new Date(`${p.month}-01T00:00:00.000Z`);
      return d >= start && d < end;
    });

    const buckets = {};
    countedPayments.forEach((p) => {
      const net = Number(p.netAmount ?? Math.max((p.amount || 0) - (p.feeAmount || 0), 0));
      const key = groupKey(p.date, periodType);
      addBucket(buckets, key, { incomeUSD: toUSD(net, p.currency || p.project?.currency || 'USD', rate), incomePKR: toPKR(net, p.currency || p.project?.currency || 'USD', rate) });
    });
    countedExpenses.forEach((e) => {
      const key = groupKey(e.date, periodType);
      addBucket(buckets, key, { expensesUSD: toUSD(e.amount || 0, e.currency || 'PKR', rate), expensesPKR: toPKR(e.amount || 0, e.currency || 'PKR', rate) });
    });
    countedPayrolls.forEach((p) => {
      const d = new Date(`${p.month}-01T00:00:00.000Z`);
      const key = groupKey(d, periodType);
      addBucket(buckets, key, { payrollUSD: toUSD(p.netSalary || 0, p.currency || 'PKR', rate), payrollPKR: toPKR(p.netSalary || 0, p.currency || 'PKR', rate) });
    });
    logs.forEach((l) => {
      const key = groupKey(l.date, periodType);
      addBucket(buckets, key, { hours: Number(l.hours || 0), taskUpdates: 1 });
    });

    const timeline = Object.values(buckets).sort((a,b) => a.period.localeCompare(b.period)).map((b) => ({ ...b, profitUSD: b.incomeUSD - b.expensesUSD - b.payrollUSD, profitPKR: b.incomePKR - b.expensesPKR - b.payrollPKR }));
    const totals = timeline.reduce((s, b) => ({
      incomeUSD: s.incomeUSD + b.incomeUSD,
      incomePKR: s.incomePKR + b.incomePKR,
      expensesUSD: s.expensesUSD + b.expensesUSD,
      expensesPKR: s.expensesPKR + b.expensesPKR,
      payrollUSD: s.payrollUSD + b.payrollUSD,
      payrollPKR: s.payrollPKR + b.payrollPKR,
      hours: s.hours + b.hours,
      taskUpdates: s.taskUpdates + b.taskUpdates,
    }), { incomeUSD:0, incomePKR:0, expensesUSD:0, expensesPKR:0, payrollUSD:0, payrollPKR:0, hours:0, taskUpdates:0 });
    totals.profitUSD = totals.incomeUSD - totals.expensesUSD - totals.payrollUSD;
    totals.profitPKR = totals.incomePKR - totals.expensesPKR - totals.payrollPKR;

    const expenseByCategory = {};
    countedExpenses.forEach((e) => { expenseByCategory[e.category] = (expenseByCategory[e.category] || 0) + toPKR(e.amount || 0, e.currency || 'PKR', rate); });
    const payrollByDepartment = {};
    countedPayrolls.forEach((p) => { payrollByDepartment[p.department || 'General'] = (payrollByDepartment[p.department || 'General'] || 0) + toPKR(p.netSalary || 0, p.currency || 'PKR', rate); });
    // The same rule as on the project pages: past its deadline and not delivered is late, unless it is worse than that.
    const today = todayKey();
    const healthOf = (p) => {
      if (p.status !== 'active') return p.status;
      if (FINISHED.includes(p.deliveryStage)) return 'delivered';
      const health = p.healthStatus || 'on_track';
      return health === 'on_track' && p.deadline && keyOf(p.deadline) < today ? 'late' : health;
    };
    const projectHealth = projects.reduce((acc, p) => { const k = healthOf(p); acc[k] = (acc[k] || 0) + 1; return acc; }, {});

    res.json({
      success: true,
      data: {
        salariesHidden: !salaries,
        filters: { start, end, periodType, exchangeRate: rate },
        totals,
        timeline,
        expenseByCategory: Object.entries(expenseByCategory).map(([category, amountPKR]) => ({ category, amountPKR, amountUSD: toUSD(amountPKR, 'PKR', rate) })),
        payrollByDepartment: Object.entries(payrollByDepartment).map(([department, amountPKR]) => ({ department, amountPKR, amountUSD: toUSD(amountPKR, 'PKR', rate) })),
        projectHealth: Object.entries(projectHealth).map(([status, count]) => ({ status, count })),
        projects: projects.map((p) => ({ _id: p._id, name: p.name, platform: p.platform, status: p.status, healthStatus: p.healthStatus, completionPercent: p.completionPercent, projectManagers: p.projectManagers })),
        pendingApprovals: runs.filter((r) => ['submitted', 'under_review', 'amendment_requested'].includes(r.status)),
        payrollRequests: runs,
        assignments,
        logs: logs.slice(0, 100),
      },
    });
  } catch (err) { next(err); }
});

module.exports = router;
