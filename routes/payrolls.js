const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Payroll = require('../models/Payroll');
const Employee = require('../models/Employee');
const PayrollRun = require('../models/PayrollRun');
const { protect, requirePermission, restrictTo } = require('../middleware/auth');
const { getCurrencySetting, toPKR, toUSD, normalizeCurrency } = require('../utils/currency');
const { SALARY_ROLES } = require('../utils/salaryAccess');
const { containsText } = require('../utils/query');
const { isMonthKey } = require('../utils/calendar');
const { prepareMonth } = require('../utils/accounts/pay');
const { assertOpen } = require('../utils/accounts/periods');
const { settingsFor } = require('../utils/accounts/settings');

router.use(protect, restrictTo(...SALARY_ROLES), requirePermission('payrolls'));

async function syncOpenPayrollRuns(owner, month, byUserId) {
  if (!month) return;
  const setting = await getCurrencySetting(owner);
  const rate = setting.usdToPkrRate || 280;
  const payrolls = await Payroll.find({ owner, month }).lean();
  const grossTotal = payrolls.reduce((sum, p) => sum + toPKR(p.grossSalary || 0, p.currency || 'PKR', rate), 0);
  const netTotal = payrolls.reduce((sum, p) => sum + toPKR(p.netSalary || 0, p.currency || 'PKR', rate), 0);
  const deductionsTotal = payrolls.reduce((sum, p) => sum + toPKR(Number(p.deductions || 0) + Number(p.advance || 0) + Number(p.loanDeduction || 0) + Number(p.tax || 0) + Number(p.eobi || 0), p.currency || 'PKR', rate), 0);
  await PayrollRun.updateMany(
    { owner, month, status: { $in: ['draft', 'submitted', 'under_review', 'amendment_requested'] } },
    {
      $set: { payrolls: payrolls.map((p) => p._id), employeeCount: payrolls.length, grossTotal, netTotal, deductionsTotal, currency: 'PKR', updatedAt: new Date() },
      $push: { history: { action: 'salary_sheet_synced', by: byUserId, comment: 'Payroll rows changed and salary request totals were refreshed automatically.' } },
    }
  );
}


// Once a salary sheet is approved, its amounts are what was signed off. Payment
// details (status, paid date, method, note) can still change.
const SIGNED_OFF_FIELDS = ['employee','employeeName','currency','month','baseSalary','allowance','bonus','overtime','deductions','advance','loanDeduction','tax','eobi','eobiEmployer'];
const isSignedOff = (payrollId, owner) => PayrollRun.exists({ owner, payrolls: payrollId, status: { $in: ['approved', 'paid'] } });
const LOCKED_MESSAGE = 'This payroll is part of an approved salary sheet. Ask the Super Admin to request an amendment before changing it.';

const findDuplicate = (owner, employee, month, exceptId) => (employee
  ? Payroll.exists({ owner, employee, month, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
  : null);
const DUPLICATE_MESSAGE = 'This employee already has a payroll record for that month. Edit the existing record instead.';

router.get('/', async (req, res, next) => {
  try {
    const { status, month, year, employee, department, q, sort = '-month' } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (month) filter.month = month;
    if (!month && year) filter.month = new RegExp(`^${year}-`);
    if (department) filter.department = containsText(department);
    if (q) filter.$or = [{ employeeName: containsText(q) }, { role: containsText(q) }, { department: containsText(q) }];
    if (employee) filter.employee = employee;
    const [setting, { company }] = await Promise.all([getCurrencySetting(req.companyOwnerId), settingsFor(req.companyOwnerId)]);
    const rate = setting.usdToPkrRate || 280;
    const payrolls = await Payroll.find(filter).populate('employee', 'employeeName designation department bankName bankAccountNumber').populate('createdBy', 'name role').sort(sort).lean();
    res.json({ success: true, data: payrolls.map(p => ({ ...p, currency: normalizeCurrency(p.currency, 'PKR'), netSalaryUSD: toUSD(p.netSalary, p.currency || 'PKR', rate), netSalaryPKR: toPKR(p.netSalary, p.currency || 'PKR', rate), grossSalaryUSD: toUSD(p.grossSalary, p.currency || 'PKR', rate), grossSalaryPKR: toPKR(p.grossSalary, p.currency || 'PKR', rate) })), currencySettings: setting, company });
  } catch (err) { next(err); }
});

// Works out the salaries that are still missing for a month. Without `employees` it only shows them;
// with it, the chosen ones are added to the sheet.
router.post('/prepare', async (req, res, next) => {
  try {
    const { month, employees, cutAbsence = true } = req.body;
    if (!isMonthKey(month)) return res.status(400).json({ success: false, message: 'Choose a month.' });
    const settings = await settingsFor(req.companyOwnerId);
    const { ready, skipped } = await prepareMonth(req.companyOwnerId, month, settings, { cutAbsence: !!cutAbsence });
    if (!Array.isArray(employees)) return res.json({ success: true, data: { ready, skipped, salaryTax: settings.salaryTax, eobi: settings.eobi } });
    await assertOpen(req.companyOwnerId, month);
    // An approved sheet is what was signed off, so nobody is added to it quietly.
    if (await PayrollRun.exists({ owner: req.companyOwnerId, month, status: { $in: ['approved', 'paid'] } })) return res.status(409).json({ success: false, message: 'The salary sheet for this month is already approved. Ask for an amendment first.' });
    const chosen = ready.filter((r) => employees.includes(String(r.employee)));
    if (!chosen.length) return res.status(400).json({ success: false, message: 'Choose at least one person.' });
    await Payroll.create(chosen.map(({ notes, net, ...row }) => ({ ...row, note: notes.join('. ').slice(0, 500), owner: req.companyOwnerId, createdBy: req.user._id })));
    await syncOpenPayrollRuns(req.companyOwnerId, month, req.user._id);
    res.status(201).json({ success: true, data: { added: chosen.length } });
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
    if (req.body.employee) {
      employeeDoc = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId });
      if (!employeeDoc) return res.status(404).json({ success: false, message: 'Employee not found.' });
      if (await findDuplicate(req.companyOwnerId, employeeDoc._id, req.body.month)) return res.status(409).json({ success: false, message: DUPLICATE_MESSAGE });
    }
    await assertOpen(req.companyOwnerId, req.body.month, req.body.status === 'paid' && req.body.paidDate);
    const payload = {
      ...req.body,
      owner: req.companyOwnerId,
      createdBy: req.user._id,
      employee: employeeDoc?._id || null,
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
    const allowed = ['employee','employeeName','role','department','currency','month','workingDays','presentDays','paidLeaves','unpaidLeaves','absentDays','lateDays','baseSalary','allowance','bonus','overtime','deductions','advance','loanDeduction','tax','eobi','eobiEmployer','status','paidDate','paymentMethod','note'];
    const payroll = await Payroll.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!payroll) return res.status(404).json({ success: false, message: 'Payroll record not found.' });

    const previousMonth = payroll.month;
    await assertOpen(req.companyOwnerId, previousMonth, payroll.paidDate, req.body.month, req.body.paidDate);
    allowed.forEach((k) => {
      if (req.body[k] !== undefined) payroll[k] = k === 'employee' ? (req.body[k] || null) : req.body[k];
    });

    if (SIGNED_OFF_FIELDS.some((k) => payroll.isModified(k)) && await isSignedOff(payroll._id, req.companyOwnerId)) {
      return res.status(409).json({ success: false, message: LOCKED_MESSAGE });
    }
    if (payroll.isModified('employee') && payroll.employee && !(await Employee.exists({ _id: payroll.employee, owner: req.companyOwnerId }))) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }
    if ((payroll.isModified('employee') || payroll.isModified('month')) && await findDuplicate(req.companyOwnerId, payroll.employee, payroll.month, payroll._id)) {
      return res.status(409).json({ success: false, message: DUPLICATE_MESSAGE });
    }

    await payroll.save();
    if (previousMonth !== payroll.month) await syncOpenPayrollRuns(req.companyOwnerId, previousMonth, req.user._id);
    await syncOpenPayrollRuns(req.companyOwnerId, payroll.month, req.user._id);
    res.json({ success: true, data: payroll });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (await isSignedOff(req.params.id, req.companyOwnerId)) return res.status(409).json({ success: false, message: LOCKED_MESSAGE });
    const found = await Payroll.findOne({ _id: req.params.id, owner: req.companyOwnerId }).select('month paidDate').lean();
    if (found) await assertOpen(req.companyOwnerId, found.month, found.paidDate);
    const payroll = await Payroll.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId });
    if (!payroll) return res.status(404).json({ success: false, message: 'Payroll record not found.' });
    await syncOpenPayrollRuns(req.companyOwnerId, payroll.month, req.user._id);
    res.json({ success: true, message: 'Payroll deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
