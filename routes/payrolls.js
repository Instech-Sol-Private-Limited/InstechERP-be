const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Payroll = require('../models/Payroll');
const Employee = require('../models/Employee');
const PayrollRun = require('../models/PayrollRun');
const { protect, requirePermission } = require('../middleware/auth');
const { getCurrencySetting, toPKR, toUSD, normalizeCurrency } = require('../utils/currency');

router.use(protect, requirePermission('payrolls'));

async function syncOpenPayrollRuns(owner, month, byUserId) {
  if (!month) return;
  const setting = await getCurrencySetting(owner);
  const rate = setting.usdToPkrRate || 280;
  const payrolls = await Payroll.find({ owner, month }).lean();
  const grossTotal = payrolls.reduce((sum, p) => sum + toPKR(p.grossSalary || 0, p.currency || 'PKR', rate), 0);
  const netTotal = payrolls.reduce((sum, p) => sum + toPKR(p.netSalary || 0, p.currency || 'PKR', rate), 0);
  const deductionsTotal = payrolls.reduce((sum, p) => sum + toPKR(Number(p.deductions || 0) + Number(p.advance || 0) + Number(p.loanDeduction || 0) + Number(p.tax || 0), p.currency || 'PKR', rate), 0);
  await PayrollRun.updateMany(
    { owner, month, status: { $in: ['draft', 'submitted', 'under_review', 'amendment_requested'] } },
    {
      $set: { payrolls: payrolls.map((p) => p._id), employeeCount: payrolls.length, grossTotal, netTotal, deductionsTotal, currency: 'PKR', updatedAt: new Date() },
      $push: { history: { action: 'salary_sheet_synced', by: byUserId, comment: 'Payroll rows changed and salary request totals were refreshed automatically.' } },
    }
  );
}


router.get('/', async (req, res, next) => {
  try {
    const { status, month, year, employee, department, q, sort = '-month' } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (month) filter.month = month;
    if (!month && year) filter.month = new RegExp(`^${year}-`);
    if (department) filter.department = new RegExp(department, 'i');
    if (q) filter.$or = [{ employeeName: new RegExp(q, 'i') }, { role: new RegExp(q, 'i') }, { department: new RegExp(q, 'i') }];
    if (employee) filter.employee = employee;
    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const payrolls = await Payroll.find(filter).populate('employee', 'employeeName designation department bankName bankAccountNumber').populate('createdBy', 'name role').sort(sort).lean();
    res.json({ success: true, data: payrolls.map(p => ({ ...p, currency: normalizeCurrency(p.currency, 'PKR'), netSalaryUSD: toUSD(p.netSalary, p.currency || 'PKR', rate), netSalaryPKR: toPKR(p.netSalary, p.currency || 'PKR', rate), grossSalaryUSD: toUSD(p.grossSalary, p.currency || 'PKR', rate), grossSalaryPKR: toPKR(p.grossSalary, p.currency || 'PKR', rate) })), currencySettings: setting });
  } catch (err) { next(err); }
});

router.post('/', [
  body('employeeName').optional().trim(),
  body('month').matches(/^\d{4}-\d{2}$/).withMessage('Month must be YYYY-MM'),
  body('baseSalary').isFloat({ min: 0 }).withMessage('Base salary must be positive'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    let employeeDoc = null;
    if (req.body.employee) employeeDoc = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId });
    const payload = {
      ...req.body,
      owner: req.companyOwnerId,
      createdBy: req.user._id,
      employee: employeeDoc?._id || req.body.employee || null,
      employeeName: req.body.employeeName || employeeDoc?.employeeName,
      role: req.body.role || employeeDoc?.designation || '',
      department: req.body.department || employeeDoc?.department || '',
      currency: normalizeCurrency(req.body.currency, 'PKR'),
    };
    if (!payload.employeeName) return res.status(400).json({ success: false, message: 'Employee name is required.' });
    const payroll = await Payroll.create(payload);
    await syncOpenPayrollRuns(req.companyOwnerId, payroll.month, req.user._id);
    res.status(201).json({ success: true, data: payroll });
  } catch (err) { next(err); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const allowed = ['employee','employeeName','role','department','currency','month','workingDays','presentDays','paidLeaves','unpaidLeaves','absentDays','lateDays','baseSalary','allowance','bonus','overtime','deductions','advance','loanDeduction','tax','status','paidDate','paymentMethod','note'];
    const payroll = await Payroll.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!payroll) return res.status(404).json({ success: false, message: 'Payroll record not found.' });

    allowed.forEach((k) => {
      if (req.body[k] !== undefined) payroll[k] = req.body[k];
    });

    await payroll.save();
    await syncOpenPayrollRuns(req.companyOwnerId, payroll.month, req.user._id);
    res.json({ success: true, data: payroll });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const payroll = await Payroll.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId });
    if (!payroll) return res.status(404).json({ success: false, message: 'Payroll record not found.' });
    await syncOpenPayrollRuns(req.companyOwnerId, payroll.month, req.user._id);
    res.json({ success: true, message: 'Payroll deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
