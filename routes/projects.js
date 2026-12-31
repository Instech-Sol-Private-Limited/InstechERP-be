const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Project = require('../models/Project');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const Payroll = require('../models/Payroll');
const ProjectAssignment = require('../models/ProjectAssignment');
const TimeLog = require('../models/TimeLog');
const User = require('../models/User');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');
const { getCurrencySetting, normalizeCurrency, toPKR, toUSD, convert } = require('../utils/currency');
const { canSeeSalaries, visibleExpenses } = require('../utils/salaryAccess');
const { recalcProjectFinancials } = require('../utils/projectOps');
const Invoice = require('../models/Invoice');
const ChangeRequest = require('../models/ChangeRequest');
const Lead = require('../models/Lead');
const PaymentStage = require('../models/PaymentStage');
const ProjectPlan = require('../models/ProjectPlan');
const ProjectTask = require('../models/ProjectTask');
const ProjectUpdate = require('../models/ProjectUpdate');
const DEVELOPMENT = ['CodeReview', 'BugReport', 'TestCase', 'TestRun', 'Release', 'TechSheet', 'TechNote'].map((name) => require(`../models/${name}`));
const { noteStage } = require('../utils/projects/progress');
const { assertOpen } = require('../utils/accounts/periods');
const { projectCreated, projectChanged } = require('../utils/recordEvents');

router.use(protect);
router.use(restrictTo('superadmin', 'admin', 'accountant'), requirePermission('projects'));
const canManage = restrictTo('superadmin', 'admin'); // the accountant can only view projects

const companyMemberIds = async (req) => {
  const members = await User.find({
    $or: [{ _id: req.companyOwnerId }, { companyOwner: req.companyOwnerId }, { createdBy: req.companyOwnerId }],
  }).select('_id').lean();
  return members.map((m) => m._id);
};

const projectFilter = async (req) => ({ user: { $in: await companyMemberIds(req) } });

async function enrichProjects(projects, setting) {
  const rate = setting?.usdToPkrRate || 280;
  const ids = projects.map((p) => p._id);
  const [payments, assignments, logs] = await Promise.all([
    Payment.find({ project: { $in: ids } }).select('project').lean(),
    ProjectAssignment.find({ project: { $in: ids } }).select('project employee').lean(),
    TimeLog.find({ project: { $in: ids } }).select('project').sort('-date -createdAt').lean(),
  ]);

  const paymentCount = {};
  payments.forEach((p) => { paymentCount[p.project] = (paymentCount[p.project] || 0) + 1; });
  const assignedEmployees = {};
  assignments.forEach((a) => { (assignedEmployees[a.project] ||= []).push(String(a.employee)); });
  const latestLogId = {};
  logs.forEach((l) => { latestLogId[l.project] ||= l._id; }); // newest first
  const latestLogs = await TimeLog.find({ _id: { $in: Object.values(latestLogId) } }).populate('employee', 'employeeName').populate('loggedBy', 'name role').lean();
  const latestLog = Object.fromEntries(latestLogs.map((l) => [String(l.project), l]));

  return projects.map((p) => {
    const id = String(p._id);
    return {
      ...p,
      currency: normalizeCurrency(p.currency, p.platform === 'direct' ? 'PKR' : 'USD'),
      totalEarnedUSD: toUSD(p.totalEarned || 0, p.currency, rate),
      totalEarnedPKR: toPKR(p.totalEarned || 0, p.currency, rate),
      netEarnedUSD: toUSD(p.netEarned || 0, p.currency, rate),
      netEarnedPKR: toPKR(p.netEarned || 0, p.currency, rate),
      fixedAmountUSD: toUSD(p.fixedAmount || 0, p.currency, rate),
      fixedAmountPKR: toPKR(p.fixedAmount || 0, p.currency, rate),
      hourlyRateUSD: toUSD(p.hourlyRate || 0, p.currency, rate),
      hourlyRatePKR: toPKR(p.hourlyRate || 0, p.currency, rate),
      exchangeRate: rate,
      paymentCount: paymentCount[id] || 0,
      assignmentCount: (assignedEmployees[id] || []).length,
      resourceCount: new Set(assignedEmployees[id]).size,
      latestTimeLog: latestLog[id] || null,
    };
  });
}

router.get('/', async (req, res, next) => {
  try {
    const { status, platform, type, sort = '-createdAt', page = 1, limit = 20 } = req.query;
    const filter = await projectFilter(req);
    if (status) filter.status = status;
    if (platform) filter.platform = platform;
    if (type) filter.type = type;

    const skip = (Number(page) - 1) * Number(limit);
    const setting = await getCurrencySetting(req.companyOwnerId);
    const [projects, total] = await Promise.all([
      Project.find(filter).populate('projectManagers', 'name email role status').sort(sort).skip(skip).limit(Number(limit)).lean(),
      Project.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: await enrichProjects(projects, setting),
      currencySettings: setting,
      pagination: { total, page: Number(page), limit: Number(limit), pages: Math.ceil(total / Number(limit)) },
    });
  } catch (err) { next(err); }
});

router.get('/stats', async (req, res, next) => {
  try {
    const memberIds = await companyMemberIds(req);

    const [projects, payments, expenses, payrolls, assignments, timeLogs] = await Promise.all([
      Project.find({ user: { $in: memberIds } }).lean(),
      Payment.find({ user: { $in: memberIds } }).lean(),
      // Without salary access, payroll is left out and profit is before salaries.
      Expense.find({ owner: req.companyOwnerId, ...visibleExpenses(req.user) }).lean(),
      canSeeSalaries(req.user) ? Payroll.find({ owner: req.companyOwnerId }).lean() : [],
      ProjectAssignment.find({ owner: req.companyOwnerId }).lean(),
      TimeLog.find({ owner: req.companyOwnerId }).lean(),
    ]);

    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const receivedPayments = payments.filter((p) => p.status !== 'pending');
    const totalEarnedUSD = receivedPayments.reduce((s, p) => s + toUSD(p.amount || 0, p.currency || 'USD', rate), 0);
    const totalEarnedPKR = receivedPayments.reduce((s, p) => s + toPKR(p.amount || 0, p.currency || 'USD', rate), 0);
    const totalEarned = totalEarnedUSD;
    const totalFeesUSD = receivedPayments.reduce((s, p) => s + toUSD(p.feeAmount || 0, p.currency || 'USD', rate), 0);
    const totalFeesPKR = receivedPayments.reduce((s, p) => s + toPKR(p.feeAmount || 0, p.currency || 'USD', rate), 0);
    const totalFees = totalFeesUSD;
    const netEarnedUSD = receivedPayments.reduce((s, p) => s + toUSD(p.netAmount || Math.max((p.amount || 0) - (p.feeAmount || 0), 0), p.currency || 'USD', rate), 0);
    const netEarnedPKR = receivedPayments.reduce((s, p) => s + toPKR(p.netAmount || Math.max((p.amount || 0) - (p.feeAmount || 0), 0), p.currency || 'USD', rate), 0);
    const netEarned = netEarnedUSD;
    const pendingAmountUSD = payments.filter((p) => p.status === 'pending').reduce((s, p) => s + toUSD(p.amount || 0, p.currency || 'USD', rate), 0);
    const pendingAmountPKR = payments.filter((p) => p.status === 'pending').reduce((s, p) => s + toPKR(p.amount || 0, p.currency || 'USD', rate), 0);
    const pendingAmount = pendingAmountUSD;
    const totalHours = receivedPayments.reduce((s, p) => s + (p.hours || 0), 0);
    const totalOperationalHours = timeLogs.reduce((s, l) => s + (l.hours || 0), 0);
    const activeProjects = projects.filter((p) => p.status === 'active').length;
    const completedProjects = projects.filter((p) => p.status === 'completed').length;
    const expectedRevenueUSD = projects.reduce((s, p) => s + toUSD(p.type === 'fixed' ? (p.fixedAmount || 0) : ((p.hourlyRate || 0) * (p.totalHours || 0)), p.currency || (p.platform === 'direct' ? 'PKR' : 'USD'), rate), 0);
    const expectedRevenuePKR = projects.reduce((s, p) => s + toPKR(p.type === 'fixed' ? (p.fixedAmount || 0) : ((p.hourlyRate || 0) * (p.totalHours || 0)), p.currency || (p.platform === 'direct' ? 'PKR' : 'USD'), rate), 0);
    const expectedRevenue = expectedRevenueUSD;
    const outstandingUSD = Math.max(expectedRevenueUSD - totalEarnedUSD, 0);
    const outstandingPKR = Math.max(expectedRevenuePKR - totalEarnedPKR, 0);
    const outstanding = outstandingUSD;
    const now = new Date();
    const overdueProjects = projects.filter((p) => p.status === 'active' && p.deadline && new Date(p.deadline) < now).length;
    const paidExpenses = expenses.filter((e) => e.status !== 'pending');
    const totalExpensesUSD = paidExpenses.reduce((s, e) => s + toUSD(e.amount || 0, e.currency || 'PKR', rate), 0);
    const totalExpensesPKR = paidExpenses.reduce((s, e) => s + toPKR(e.amount || 0, e.currency || 'PKR', rate), 0);
    const totalExpenses = totalExpensesUSD;
    const paidPayrolls = payrolls.filter((p) => p.status === 'paid');
    const totalPayrollUSD = paidPayrolls.reduce((s, p) => s + toUSD(p.netSalary || 0, p.currency || 'PKR', rate), 0);
    const totalPayrollPKR = paidPayrolls.reduce((s, p) => s + toPKR(p.netSalary || 0, p.currency || 'PKR', rate), 0);
    const totalPayroll = totalPayrollUSD;
    const businessProfitUSD = netEarnedUSD - totalExpensesUSD - totalPayrollUSD;
    const businessProfitPKR = netEarnedPKR - totalExpensesPKR - totalPayrollPKR;
    const businessProfit = businessProfitUSD;

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const monthlyMap = {};
    const expenseMonthlyMap = {};
    const payrollMonthlyMap = {};
    receivedPayments.filter((p) => new Date(p.date) >= sixMonthsAgo).forEach((p) => {
      const d = new Date(p.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthlyMap[key] = (monthlyMap[key] || 0) + toUSD(p.netAmount || Math.max((p.amount || 0) - (p.feeAmount || 0), 0), p.currency || 'USD', rate);
    });
    paidExpenses.filter((e) => new Date(e.date) >= sixMonthsAgo).forEach((e) => {
      const d = new Date(e.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      expenseMonthlyMap[key] = (expenseMonthlyMap[key] || 0) + toUSD(e.amount || 0, e.currency || 'PKR', rate);
    });
    payrolls.filter((p) => p.status === 'paid' && p.month).forEach((p) => {
      payrollMonthlyMap[p.month] = (payrollMonthlyMap[p.month] || 0) + toUSD(p.netSalary || 0, p.currency || 'PKR', rate);
    });

    const platformMap = {};
    projects.forEach((p) => { platformMap[p.platform] = (platformMap[p.platform] || 0) + toUSD(p.netEarned || Math.max((p.totalEarned || 0) - (p.totalFees || 0), 0), p.currency || (p.platform === 'direct' ? 'PKR' : 'USD'), rate); });

    res.json({
      success: true,
      data: {
        salariesHidden: !canSeeSalaries(req.user),
        exchangeRate: rate,
        totalEarned, totalEarnedUSD, totalEarnedPKR,
        totalFees, totalFeesUSD, totalFeesPKR,
        netEarned, netEarnedUSD, netEarnedPKR,
        pendingAmount, pendingAmountUSD, pendingAmountPKR,
        totalHours,
        totalOperationalHours,
        activeProjects,
        completedProjects,
        totalProjects: projects.length,
        activeAssignments: assignments.filter((a) => a.status === 'active').length,
        taskUpdates: timeLogs.length,
        expectedRevenue, expectedRevenueUSD, expectedRevenuePKR,
        outstanding, outstandingUSD, outstandingPKR,
        overdueProjects,
        avgHourlyRate: totalHours > 0 ? netEarned / totalHours : 0,
        monthlyEarnings: Object.entries(monthlyMap).sort(([a], [b]) => a.localeCompare(b)).map(([month, amount]) => ({ month, amount })),
        totalExpenses, totalExpensesUSD, totalExpensesPKR,
        totalPayroll, totalPayrollUSD, totalPayrollPKR,
        businessProfit, businessProfitUSD, businessProfitPKR,
        expenseRatio: netEarned > 0 ? ((totalExpenses + totalPayroll) / netEarned) * 100 : 0,
        monthlyFinance: Array.from(new Set([...Object.keys(monthlyMap), ...Object.keys(expenseMonthlyMap), ...Object.keys(payrollMonthlyMap)])).sort().map((month) => ({ month, income: monthlyMap[month] || 0, expenses: expenseMonthlyMap[month] || 0, payroll: payrollMonthlyMap[month] || 0, profit: (monthlyMap[month] || 0) - (expenseMonthlyMap[month] || 0) - (payrollMonthlyMap[month] || 0) })),
        platformBreakdown: Object.entries(platformMap).map(([platform, amount]) => ({ platform, amount })),
      },
    });
  } catch (err) { next(err); }
});


router.get('/project-managers', async (req, res, next) => {
  try {
    const managers = await User.find({ role: 'project_manager', companyOwner: req.companyOwnerId, status: 'active' }).select('name email role status').sort('name').lean();
    res.json({ success: true, data: managers });
  } catch (err) { next(err); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const project = await Project.findOne({ _id: req.params.id, ...(await projectFilter(req)) }).populate('projectManagers', 'name email role status');
    if (!project) return res.status(404).json({ success: false, message: 'Project not found.' });

    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const [assignments, timeLogs, changes, taskCount] = await Promise.all([
      ProjectAssignment.find({ project: project._id, owner: req.companyOwnerId }).populate('employee', 'employeeName designation department status email').populate('createdBy', 'name role').sort('-createdAt').lean(),
      TimeLog.find({ project: project._id, owner: req.companyOwnerId }).populate('employee', 'employeeName designation department').populate('loggedBy', 'name role').sort('-date -createdAt').lean(),
      ChangeRequest.find({ project: project._id, status: 'accepted' }).select('title hours price currency answeredAt').sort('-answeredAt').lean(),
      ProjectTask.countDocuments({ project: project._id }),
    ]);

    const p = project.toObject();
    res.json({ success: true, data: { ...p, currency: normalizeCurrency(p.currency, p.platform === 'direct' ? 'PKR' : 'USD'), totalEarnedUSD: toUSD(p.totalEarned || 0, p.currency, rate), totalEarnedPKR: toPKR(p.totalEarned || 0, p.currency, rate), netEarnedUSD: toUSD(p.netEarned || 0, p.currency, rate), netEarnedPKR: toPKR(p.netEarned || 0, p.currency, rate), hourlyRateUSD: toUSD(p.hourlyRate || 0, p.currency, rate), hourlyRatePKR: toPKR(p.hourlyRate || 0, p.currency, rate), fixedAmountUSD: toUSD(p.fixedAmount || 0, p.currency, rate), fixedAmountPKR: toPKR(p.fixedAmount || 0, p.currency, rate), exchangeRate: rate, assignments, timeLogs, changes, taskCount } });
  } catch (err) { next(err); }
});

router.post('/', canManage, [
  body('name').trim().notEmpty().withMessage('Project name is required'),
  body('platform').isIn(['upwork', 'fiverr', 'direct', 'other']).withMessage('Invalid platform'),
  body('type').isIn(['hourly', 'fixed']).withMessage('Type must be hourly or fixed'),
  body('hourlyRate').optional().isFloat({ min: 0 }),
  body('fixedAmount').optional().isFloat({ min: 0 }),
  body('serviceFeePercent').optional().isFloat({ min: 0, max: 100 }),
  body('taxPercent').optional().isFloat({ min: 0, max: 100 }),
  body('priority').optional().isIn(['low', 'medium', 'high', 'urgent']),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });

    const { name, description, platform, type, hourlyRate, fixedAmount, currency, clientName, clientEmail, priority, serviceFeePercent, taxPercent, deadline, tags, startDate, status, projectManagers, deliveryStage, healthStatus, completionPercent } = req.body;
    const projectCurrency = normalizeCurrency(currency, ['upwork','fiverr'].includes(platform) ? 'USD' : 'PKR');
    if (type === 'hourly' && !hourlyRate) return res.status(400).json({ success: false, message: 'Hourly rate is required for hourly projects.' });
    if (type === 'fixed' && !fixedAmount) return res.status(400).json({ success: false, message: 'Fixed amount is required for fixed-price projects.' });

    const managers = Array.isArray(projectManagers) ? projectManagers : [];
    const validManagers = managers.length
      ? await User.find({ _id: { $in: managers }, role: 'project_manager', companyOwner: req.companyOwnerId }).select('_id').lean()
      : [];

    const project = await Project.create({
      user: req.user._id,
      name, description, platform, currency: projectCurrency, type,
      hourlyRate: type === 'hourly' ? hourlyRate : null,
      fixedAmount: type === 'fixed' ? fixedAmount : null,
      clientName, clientEmail, priority, serviceFeePercent, taxPercent, deadline, tags, startDate, status,
      projectManagers: validManagers.map((m) => m._id),
      deliveryStage, healthStatus, completionPercent,
    });

    projectCreated(project, { owner: req.companyOwnerId, actor: req.user._id });
    res.status(201).json({ success: true, data: project });
  } catch (err) { next(err); }
});

router.patch('/:id', canManage, async (req, res, next) => {
  try {
    const allowed = ['name', 'description', 'platform', 'clientName', 'clientEmail', 'priority', 'serviceFeePercent', 'taxPercent', 'deadline', 'tags', 'status', 'hourlyRate', 'fixedAmount', 'currency', 'endDate', 'projectManagers', 'deliveryStage', 'healthStatus', 'completionPercent'];
    const updates = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });

    if (Array.isArray(updates.projectManagers)) {
      const validManagers = await User.find({ _id: { $in: updates.projectManagers }, role: 'project_manager', companyOwner: req.companyOwnerId }).select('_id').lean();
      updates.projectManagers = validManagers.map((m) => m._id);
    }

    // With tasks, progress is worked out from them.
    if (updates.completionPercent !== undefined && (await ProjectTask.exists({ project: req.params.id }))) delete updates.completionPercent;
    const before = await Project.findOne({ _id: req.params.id, ...(await projectFilter(req)) }).select('status deliveryStage healthStatus').lean();
    const project = await Project.findOneAndUpdate(
      { _id: req.params.id, ...(await projectFilter(req)) },
      updates,
      { new: true, runValidators: true }
    ).populate('projectManagers', 'name email role status');

    if (!project) return res.status(404).json({ success: false, message: 'Project not found.' });
    await noteStage(req.companyOwnerId, before, project);
    projectChanged(before, project, { owner: req.companyOwnerId, actor: req.user._id });
    if (['currency', 'serviceFeePercent', 'taxPercent', 'hourlyRate', 'fixedAmount'].some((field) => updates[field] !== undefined)) {
      await recalcProjectFinancials(project._id, req.companyOwnerId);
    }
    res.json({ success: true, data: project });
  } catch (err) { next(err); }
});

router.delete('/:id', canManage, async (req, res, next) => {
  try {
    const mine = { _id: req.params.id, ...(await projectFilter(req)) };
    if (!(await Project.exists(mine))) return res.status(404).json({ success: false, message: 'Project not found.' });
    if (await Invoice.exists({ project: req.params.id, status: { $ne: 'draft' } })) return res.status(409).json({ success: false, message: 'There are invoices for this project, so it cannot be deleted. Set it to completed or cancelled instead.' });
    // Its payments go too, so none of them may be in a closed month.
    await assertOpen(req.companyOwnerId, ...(await Payment.find({ project: req.params.id }).distinct('date')));
    const project = await Project.findOneAndDelete(mine);
    if (!project) return res.status(404).json({ success: false, message: 'Project not found.' });
    await Promise.all([
      Lead.updateMany({ project: req.params.id }, { project: null }),
      Payment.deleteMany({ project: req.params.id }),
      Invoice.deleteMany({ project: req.params.id }),
      ProjectAssignment.deleteMany({ project: req.params.id, owner: req.companyOwnerId }),
      TimeLog.deleteMany({ project: req.params.id, owner: req.companyOwnerId }),
      ...[PaymentStage, ProjectPlan, ProjectTask, ProjectUpdate, ChangeRequest, ...DEVELOPMENT].map((model) => model.deleteMany({ project: req.params.id })),
    ]);
    res.json({ success: true, message: 'Project, payments, assignments and time logs deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
