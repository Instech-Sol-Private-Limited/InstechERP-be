const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const PayrollRun = require('../models/PayrollRun');
const Payroll = require('../models/Payroll');
const { protect, requirePermission, restrictTo } = require('../middleware/auth');
const { SALARY_ROLES } = require('../utils/salaryAccess');
const { hasFullAccess } = require('../utils/roles');
const { payrollEvent } = require('../utils/recordEvents');
const { assertOpen } = require('../utils/accounts/periods');
const { readAccount } = require('../utils/accounts/ledger');
const { todayKey } = require('../utils/calendar');
const { getCurrencySetting, toPKR } = require('../utils/currency');

router.use(protect, restrictTo(...SALARY_ROLES), requirePermission('payrolls'));

function canReview(req) {
  return hasFullAccess(req.user);
}

async function calculateMonth(owner, month, payrollIds) {
  const filter = { owner, month };
  if (Array.isArray(payrollIds) && payrollIds.length) filter._id = { $in: payrollIds };
  const setting = await getCurrencySetting(owner);
  const rate = setting.usdToPkrRate || 280;
  const payrolls = await Payroll.find(filter).lean();
  return {
    payrolls,
    employeeCount: payrolls.length,
    grossTotal: payrolls.reduce((s, p) => s + toPKR(p.grossSalary || 0, p.currency || 'PKR', rate), 0),
    netTotal: payrolls.reduce((s, p) => s + toPKR(p.netSalary || 0, p.currency || 'PKR', rate), 0),
    deductionsTotal: payrolls.reduce((s, p) => s + toPKR(Number(p.deductions || 0) + Number(p.advance || 0) + Number(p.loanDeduction || 0) + Number(p.tax || 0) + Number(p.eobi || 0), p.currency || 'PKR', rate), 0),
    rate,
  };
}

router.get('/', async (req, res, next) => {
  try {
    const { status, month, year, sort = '-createdAt' } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (month) filter.month = month;
    if (year) filter.month = new RegExp(`^${year}-`);
    const runs = await PayrollRun.find(filter)
      .populate('createdBy', 'name role')
      .populate('reviewedBy', 'name role')
      .sort(sort)
      .lean();
    res.json({ success: true, data: runs });
  } catch (err) { next(err); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const run = await PayrollRun.findOne({ _id: req.params.id, owner: req.companyOwnerId })
      .populate('createdBy', 'name role')
      .populate('reviewedBy', 'name role')
      .populate({ path: 'payrolls', populate: { path: 'employee', select: 'employeeName designation department bankName bankAccountNumber' } })
      .lean();
    if (!run) return res.status(404).json({ success: false, message: 'Payroll request not found.' });
    res.json({ success: true, data: run });
  } catch (err) { next(err); }
});

router.post('/submit-month', [
  body('month').matches(/^\d{4}-\d{2}$/).withMessage('Month must be YYYY-MM'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const existingOpen = await PayrollRun.findOne({ owner: req.companyOwnerId, month: req.body.month, status: { $in: ['submitted', 'under_review', 'amendment_requested', 'approved', 'paid'] } });
    if (existingOpen) {
      if (existingOpen.status === 'amendment_requested') {
        req.params.id = existingOpen._id;
        req.body.resubmit = true;
      } else {
        return res.status(409).json({ success: false, message: 'A payroll request for this month already exists. Update/review the existing request instead.' });
      }
    }
    if (existingOpen && existingOpen.status === 'amendment_requested') {
      const summary = await calculateMonth(req.companyOwnerId, req.body.month, req.body.payrolls);
      if (!summary.payrolls.length) return res.status(400).json({ success: false, message: 'No payroll records found for this month.' });
      existingOpen.payrolls = summary.payrolls.map((p) => p._id);
      existingOpen.employeeCount = summary.employeeCount;
      existingOpen.grossTotal = summary.grossTotal;
      existingOpen.netTotal = summary.netTotal;
      existingOpen.deductionsTotal = summary.deductionsTotal;
      existingOpen.status = 'submitted';
      existingOpen.submittedAt = new Date();
      existingOpen.reviewComment = '';
      existingOpen.amendmentReason = '';
      existingOpen.history.push({ action: 'resubmitted_after_amendment', by: req.user._id, comment: req.body.notes || req.body.note || '' });
      await existingOpen.save();
      payrollEvent('submitted', existingOpen, { owner: req.companyOwnerId, actor: req.user._id });
      return res.json({ success: true, data: existingOpen });
    }
    const summary = await calculateMonth(req.companyOwnerId, req.body.month, req.body.payrolls);
    if (!summary.payrolls.length) return res.status(400).json({ success: false, message: 'No payroll records found for this month.' });
    const run = await PayrollRun.create({
      owner: req.companyOwnerId,
      createdBy: req.user._id,
      month: req.body.month,
      title: req.body.title || `Salary sheet approval - ${req.body.month}`,
      payrolls: summary.payrolls.map((p) => p._id),
      employeeCount: summary.employeeCount,
      grossTotal: summary.grossTotal,
      netTotal: summary.netTotal,
      deductionsTotal: summary.deductionsTotal,
      notes: req.body.notes || req.body.note || '',
      status: 'submitted',
      submittedAt: new Date(),
      history: [{ action: 'submitted', by: req.user._id, comment: req.body.notes || req.body.note || '' }],
    });
    payrollEvent('submitted', run, { owner: req.companyOwnerId, actor: req.user._id });
    res.status(201).json({ success: true, data: run });
  } catch (err) { next(err); }
});

router.patch('/:id/recalculate', async (req, res, next) => {
  try {
    const run = await PayrollRun.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!run) return res.status(404).json({ success: false, message: 'Payroll request not found.' });
    if (!['amendment_requested', 'draft', 'submitted'].includes(run.status) && !canReview(req)) return res.status(403).json({ success: false, message: 'This request is locked.' });
    if (['approved', 'paid'].includes(run.status)) return res.status(409).json({ success: false, message: 'This salary sheet is approved. Request an amendment before recalculating it.' });
    const summary = await calculateMonth(req.companyOwnerId, run.month);
    run.payrolls = summary.payrolls.map((p) => p._id);
    run.employeeCount = summary.employeeCount;
    run.grossTotal = summary.grossTotal;
    run.netTotal = summary.netTotal;
    run.deductionsTotal = summary.deductionsTotal;
    if (req.body.resubmit) {
      run.status = 'submitted';
      run.submittedAt = new Date();
      run.reviewComment = '';
      run.amendmentReason = '';
    }
    run.history.push({ action: req.body.resubmit ? 'resubmitted_after_amendment' : 'recalculated', by: req.user._id, comment: req.body.notes || req.body.note || '' });
    await run.save();
    if (req.body.resubmit) payrollEvent('submitted', run, { owner: req.companyOwnerId, actor: req.user._id });
    res.json({ success: true, data: run });
  } catch (err) { next(err); }
});

router.patch('/:id/review', restrictTo('superadmin'), async (req, res, next) => {
  try {
    const { status, comment } = req.body;
    const allowed = ['under_review', 'amendment_requested', 'approved', 'rejected', 'paid'];
    if (!allowed.includes(status)) return res.status(400).json({ success: false, message: 'Invalid review status.' });
    const run = await PayrollRun.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!run) return res.status(404).json({ success: false, message: 'Payroll request not found.' });
    if (run.status === 'paid') return res.status(409).json({ success: false, message: 'This salary sheet is already paid and can no longer be changed.' });
    if (status === 'paid' && run.status !== 'approved') return res.status(409).json({ success: false, message: 'Approve the salary sheet before marking it as paid.' });
    const before = run.status;
    let where = {};
    if (status === 'paid') {
      await assertOpen(req.companyOwnerId, run.month, todayKey());
      where = await readAccount(req.companyOwnerId, req.body, 'PKR');
    }
    run.status = status;
    run.reviewedBy = req.user._id;
    run.reviewedAt = new Date();
    run.reviewComment = comment || '';
    if (status === 'amendment_requested') run.amendmentReason = comment || 'Amendment requested.';
    if (status === 'approved') run.approvedAt = new Date();
    if (status === 'paid') {
      run.paidAt = new Date();
      const rows = { _id: { $in: run.payrolls }, owner: req.companyOwnerId };
      // Someone who was already paid keeps their own date and account.
      if (where.account) await Payroll.updateMany({ ...rows, status: { $ne: 'paid' }, currency: { $ne: 'USD' } }, { account: where.account, accountAmount: null });
      await Payroll.updateMany({ ...rows, status: { $ne: 'paid' } }, { status: 'paid', paidDate: new Date() });
    }
    run.history.push({ action: status, by: req.user._id, comment: comment || '' });
    await run.save();
    const what = { amendment_requested: 'changes_requested', approved: 'approved', rejected: 'rejected', paid: 'paid' }[status];
    if (what && status !== before) payrollEvent(what, run, { owner: req.companyOwnerId, actor: req.user._id });
    res.json({ success: true, data: run });
  } catch (err) { next(err); }
});

router.delete('/:id', restrictTo('superadmin'), async (req, res, next) => {
  try {
    const run = await PayrollRun.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId });
    if (!run) return res.status(404).json({ success: false, message: 'Payroll request not found.' });
    res.json({ success: true, message: 'Payroll request deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
