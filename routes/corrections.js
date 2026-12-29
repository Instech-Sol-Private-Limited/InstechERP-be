// The report of approved attendance corrections for HR and Accounts, and what they mean for pay.
const express = require('express');
const AttendanceCorrection = require('../models/AttendanceCorrection');
const Employee = require('../models/Employee');
const PayAdjustment = require('../models/PayAdjustment');
const Payroll = require('../models/Payroll');
const { protect, restrictTo } = require('../middleware/auth');
const { accountsOnly, checkDecider } = require('../utils/accounts/access');
const { place, readAmount } = require('../utils/accounts/adjustments');
const { settingsFor } = require('../utils/accounts/settings');
const { canWithdraw } = require('../utils/approvals');
const { isMonthKey, todayKey } = require('../utils/calendar');
const { rulesFor } = require('../utils/corrections');
const { fail, hrOnly, route } = require('../utils/hr/access');
const { officeFor } = require('../utils/officeLocation');
const { SALARY_ROLES } = require('../utils/salaryAccess');

const router = express.Router();
router.use(protect, restrictTo(...SALARY_ROLES));

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const month = req.query.month || todayKey().slice(0, 7);
  if (!isMonthKey(month)) throw fail(400, 'Month must be YYYY-MM.');
  const days = { $gte: `${month}-01`, $lte: `${month}-31` };
  const load = (extra) => AttendanceCorrection.find({ owner, status: 'approved', ...extra }).populate('employee', 'employeeName designation department basicSalary').populate('steps.by checkedBy pay.by', 'name').sort('date').lean();
  const [inMonth, unsettled, open, adjustments, settings, rules] = await Promise.all([
    load({ date: days }),
    load({ 'pay.state': 'waiting' }),
    AttendanceCorrection.countDocuments({ owner, status: 'pending', date: days }),
    PayAdjustment.find({ owner, payroll: null, settlement: null }).populate('employee', 'employeeName').sort('createdAt').lean(),
    settingsFor(owner),
    rulesFor(owner),
  ]);
  const salaries = await Payroll.find({ owner, employee: { $in: unsettled.map((c) => c.employee?._id) } }).select('employee month deductions currency').lean();
  const row = (c) => {
    const { basicSalary, ...employee } = c.employee || {};
    // One day of pay, never more than was taken off that month.
    const salary = c.pay.state === 'waiting' && salaries.find((s) => String(s.employee) === String(employee._id) && s.month === c.date.slice(0, 7));
    const suggested = salary ? Math.round(Math.min((basicSalary || 0) / settings.dayDivisor, salary.deductions)) : null;
    return { ...c, employee: employee._id ? employee : null, suggested, canWithdraw: canWithdraw(req.user, 'attendance', c) && c.pay.state !== 'added' };
  };
  return { month, rows: inMonth.map(row), unsettled: unsettled.map(row), open, adjustments, rules };
}));

router.put('/rules', hrOnly, route(async (req) => {
  const setting = await officeFor(req.companyOwnerId);
  ['correctionDays', 'correctionLimit'].forEach((k) => { if (req.body[k] !== undefined) setting[k] = req.body[k]; });
  setting.updatedBy = req.user._id;
  await setting.save();
  return rulesFor(req.companyOwnerId);
}));

router.post('/checked', route(async (req) => {
  const ids = [].concat(req.body.ids || []).map(String).slice(0, 1000);
  await AttendanceCorrection.updateMany({ _id: { $in: ids }, owner: req.companyOwnerId, status: 'approved', checkedAt: null }, { $set: { checkedBy: req.user._id, checkedAt: new Date() } });
  return null;
}));

// The salary of that month was already made without this day: pay it now, or say that nothing is owed.
router.post('/:id/pay', accountsOnly, route(async (req) => {
  const filter = { _id: req.params.id, owner: req.companyOwnerId, status: 'approved', 'pay.state': 'waiting' };
  const correction = await AttendanceCorrection.findOne(filter).lean();
  if (!correction) throw fail(409, 'This correction has already been dealt with.');
  checkDecider(req.user, correction.employee);
  const nothing = req.body.nothing === true;
  const month = correction.date.slice(0, 7);
  const amount = nothing ? 0 : readAmount(req.body.amount);
  const now = { checkedBy: req.user._id, checkedAt: new Date() };
  const taken = await AttendanceCorrection.findOneAndUpdate(filter, { $set: { 'pay.state': nothing ? 'nothing' : 'added', 'pay.by': req.user._id, ...now } });
  if (!taken) throw fail(409, 'This correction has already been dealt with.');
  if (nothing) return { month: null };
  let adjustment;
  try {
    const [salary, employee] = await Promise.all([Payroll.findOne({ employee: correction.employee, month }).select('currency').lean(), Employee.exists({ _id: correction.employee })]);
    if (!employee) throw fail(409, 'This employee record no longer exists.');
    adjustment = await PayAdjustment.create({ owner: req.companyOwnerId, employee: correction.employee, month, side: 'add', amount, currency: salary?.currency || 'PKR', from: 'attendance', createdBy: req.user._id });
    await AttendanceCorrection.updateOne({ _id: correction._id }, { $set: { 'pay.adjustment': adjustment._id } });
  } catch (err) {
    await AttendanceCorrection.updateOne({ _id: correction._id }, { $set: { 'pay.state': 'waiting' } });
    throw err;
  }
  return { month: await place(adjustment, req.user) };
}));

module.exports = router;
