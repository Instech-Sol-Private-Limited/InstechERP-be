const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Payment = require('../models/Payment');
const Project = require('../models/Project');
const User = require('../models/User');
const { protect, restrictTo, requirePermission } = require('../middleware/auth');
const { getCurrencySetting, normalizeCurrency, toPKR, toUSD, convert } = require('../utils/currency');
const { runsAccounts } = require('../utils/accounts/access');
const { readAccount } = require('../utils/accounts/ledger');
const { assertOpen } = require('../utils/accounts/periods');
const { recalcProjectFinancials, recalcPaymentCumulative } = require('../utils/projectOps');

router.use(protect);
router.use(restrictTo('superadmin', 'admin', 'accountant'), requirePermission('payments'));

const companyMemberIds = async (req) => {
  const members = await User.find({ $or: [{ _id: req.companyOwnerId }, { companyOwner: req.companyOwnerId }, { createdBy: req.companyOwnerId }] }).select('_id').lean();
  return members.map((m) => m._id);
};

const recalculateProjectTotals = async (projectId, ownerId) => {
  await recalcProjectFinancials(projectId, ownerId);
};

// GET /api/payments  — all payments for user (with optional project filter)
router.get('/', async (req, res, next) => {
  try {
    const { projectId, status, month, year, weekStart, sort = '-date', page = 1, limit = 50 } = req.query;
    const memberIds = await companyMemberIds(req);
    const filter = { user: { $in: memberIds } };
    if (projectId) filter.project = projectId;
    if (status) filter.status = status;
    if (month) {
      const start = new Date(`${month}-01T00:00:00.000Z`);
      const end = new Date(start); end.setMonth(end.getMonth() + 1);
      filter.date = { $gte: start, $lt: end };
    } else if (weekStart) {
      const start = new Date(`${weekStart}T00:00:00.000Z`);
      const end = new Date(start); end.setDate(end.getDate() + 7);
      filter.date = { $gte: start, $lt: end };
    } else if (year) {
      filter.date = { $gte: new Date(`${year}-01-01T00:00:00.000Z`), $lt: new Date(`${Number(year)+1}-01-01T00:00:00.000Z`) };
    }

    const skip = (Number(page) - 1) * Number(limit);
    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const [payments, total] = await Promise.all([
      Payment.find(filter).populate('project', 'name platform type').sort(sort).skip(skip).limit(Number(limit)).lean(),
      Payment.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: payments.map((p) => ({ ...p, amountUSD: toUSD(p.amount, p.currency || 'USD', rate), amountPKR: toPKR(p.amount, p.currency || 'USD', rate), netAmountUSD: toUSD(p.netAmount, p.currency || 'USD', rate), netAmountPKR: toPKR(p.netAmount, p.currency || 'USD', rate), feeAmountUSD: toUSD(p.feeAmount, p.currency || 'USD', rate), feeAmountPKR: toPKR(p.feeAmount, p.currency || 'USD', rate), taxAmountUSD: toUSD(p.taxAmount || 0, p.currency || 'USD', rate), taxAmountPKR: toPKR(p.taxAmount || 0, p.currency || 'USD', rate) })),
      currencySettings: setting,
      pagination: { total, page: Number(page), limit: Number(limit), pages: Math.ceil(total / Number(limit)) },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/payments/project/:projectId  — all payments for a specific project
router.get('/project/:projectId', async (req, res, next) => {
  try {
    // Verify project belongs to user
    const memberIds = await companyMemberIds(req);
    const project = await Project.findOne({ _id: req.params.projectId, user: { $in: memberIds } });
    if (!project) return res.status(404).json({ success: false, message: 'Project not found.' });

    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const payments = await Payment.find({ project: req.params.projectId }).sort('date').lean();

    // Compute running cumulative total
    let running = 0;
    const paymentsWithCumulative = payments.map((p) => {
      const projectCurrency = normalizeCurrency(project.currency, project.platform === 'direct' ? 'PKR' : 'USD');
      running += convert(p.amount || 0, p.currency || projectCurrency, projectCurrency, rate);
      return { ...p, cumulativeTotal: running, cumulativeTotalUSD: toUSD(running, project.currency || 'USD', rate), cumulativeTotalPKR: toPKR(running, project.currency || 'USD', rate), amountUSD: toUSD(p.amount, p.currency || project.currency, rate), amountPKR: toPKR(p.amount, p.currency || project.currency, rate), netAmountUSD: toUSD(p.netAmount, p.currency || project.currency, rate), netAmountPKR: toPKR(p.netAmount, p.currency || project.currency, rate), feeAmountUSD: toUSD(p.feeAmount, p.currency || project.currency, rate), feeAmountPKR: toPKR(p.feeAmount, p.currency || project.currency, rate), taxAmountUSD: toUSD(p.taxAmount || 0, p.currency || project.currency, rate), taxAmountPKR: toPKR(p.taxAmount || 0, p.currency || project.currency, rate) };
    });

    res.json({ success: true, data: paymentsWithCumulative });
  } catch (err) {
    next(err);
  }
});

// POST /api/payments  — add payment to a project
router.post(
  '/',
  [
    body('projectId').notEmpty().withMessage('Project ID is required'),
    body('amount').isFloat({ min: 0 }).withMessage('Amount must be a positive number'),
    body('date').optional().isISO8601().withMessage('Date must be a valid ISO date'),
    body('hours').optional().isFloat({ min: 0 }).withMessage('Hours must be a positive number'),
    body('feeAmount').optional().isFloat({ min: 0 }).withMessage('Fee must be a positive number'),
    body('taxAmount').optional().isFloat({ min: 0 }).withMessage('Tax must be a positive number'),
    body('status').optional().isIn(['received', 'pending']),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });

      const { projectId, amount, currency, date, hours, note, feeAmount, taxAmount, status, paymentMethod } = req.body;

      // Verify project belongs to user
      const memberIds = await companyMemberIds(req);
      const project = await Project.findOne({ _id: projectId, user: { $in: memberIds } });
      if (!project) return res.status(404).json({ success: false, message: 'Project not found.' });

      await assertOpen(req.companyOwnerId, date ? new Date(date) : new Date());

      // Calculate cumulative total for this project
      const setting = await getCurrencySetting(req.companyOwnerId);
      const paymentCurrency = normalizeCurrency(currency, project.currency || (project.platform === 'direct' ? 'PKR' : 'USD'));
      const previousPayments = await Payment.find({ project: projectId });
      const projectCurrency = normalizeCurrency(project.currency, project.platform === 'direct' ? 'PKR' : 'USD');
      const previousTotal = previousPayments.reduce((s, p) => s + convert(p.amount || 0, p.currency || projectCurrency, projectCurrency, setting.usdToPkrRate || 280), 0);
      const cumulativeTotal = previousTotal + convert(Number(amount), paymentCurrency, projectCurrency, setting.usdToPkrRate || 280);
      const fee = feeAmount !== undefined ? Number(feeAmount) : Number(amount) * ((project.serviceFeePercent || 0) / 100);
      const tax = taxAmount !== undefined ? Number(taxAmount) : Number(amount) * ((project.taxPercent || 0) / 100);
      const netAmount = Math.max(Number(amount) - fee - tax, 0);

      // Accounts can say right away where the money went. Anyone else leaves that to them.
      const where = runsAccounts(req.user) && (status || 'received') === 'received' ? await readAccount(req.companyOwnerId, req.body, paymentCurrency) : {};
      const payment = await Payment.create({
        ...where,
        user: project.user,
        project: projectId,
        currency: paymentCurrency,
        exchangeRateSnapshot: setting.usdToPkrRate || 280,
        amount: Number(amount),
        feeAmount: fee,
        taxAmount: tax,
        netAmount,
        status: status || 'received',
        paymentMethod,
        date: date ? new Date(date) : new Date(),
        hours: hours ? Number(hours) : null,
        rateSnapshot: project.hourlyRate || null,
        note,
        cumulativeTotal,
      });

      await recalcPaymentCumulative(projectId, req.companyOwnerId);
      await recalculateProjectTotals(projectId, req.companyOwnerId);
      res.status(201).json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/payments/:id
router.patch('/:id', async (req, res, next) => {
  try {
    const allowed = ['amount', 'currency', 'feeAmount', 'taxAmount', 'netAmount', 'date', 'hours', 'note', 'status', 'paymentMethod'];
    const updates = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });

    const memberIds = await companyMemberIds(req);
    const existing = await Payment.findOne({ _id: req.params.id, user: { $in: memberIds } });
    if (!existing) return res.status(404).json({ success: false, message: 'Payment not found.' });

    await assertOpen(req.companyOwnerId, existing.date, updates.date && new Date(updates.date));
    // The amount on the account was typed for the old amount.
    if (['amount', 'feeAmount', 'taxAmount', 'netAmount', 'currency'].some((k) => updates[k] !== undefined) && existing.accountAmount !== null) Object.assign(updates, { account: null, accountAmount: null });

    if ((updates.amount !== undefined || updates.feeAmount !== undefined || updates.taxAmount !== undefined) && updates.netAmount === undefined) {
      const amount = updates.amount !== undefined ? Number(updates.amount) : Number(existing.amount || 0);
      const fee = updates.feeAmount !== undefined ? Number(updates.feeAmount) : Number(existing.feeAmount || 0);
      const tax = updates.taxAmount !== undefined ? Number(updates.taxAmount) : Number(existing.taxAmount || 0);
      updates.netAmount = Math.max(amount - fee - tax, 0);
    }

    const payment = await Payment.findOneAndUpdate(
      { _id: req.params.id, user: { $in: memberIds } },
      updates,
      { new: true, runValidators: true }
    );

    // Recalculate cumulative totals and project totals after update
    await recalcPaymentCumulative(payment.project, req.companyOwnerId);
    await recalculateProjectTotals(payment.project, req.companyOwnerId);

    res.json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/payments/:id
router.delete('/:id', async (req, res, next) => {
  try {
    const mine = { _id: req.params.id, user: { $in: await companyMemberIds(req) } };
    const found = await Payment.findOne(mine).select('date').lean();
    if (found) await assertOpen(req.companyOwnerId, found.date);
    const payment = await Payment.findOneAndDelete(mine);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found.' });

    await recalcPaymentCumulative(payment.project, req.companyOwnerId);
    await recalculateProjectTotals(payment.project, req.companyOwnerId);

    res.json({ success: true, message: 'Payment deleted.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
