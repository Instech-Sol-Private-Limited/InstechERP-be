// Corrections of earlier salaries. Each one goes onto the next salary that is not approved yet: straight
// away when that salary is already on a sheet, otherwise when Accounts prepares it.
const Employee = require('../../models/Employee');
const MonthClose = require('../../models/MonthClose');
const PayAdjustment = require('../../models/PayAdjustment');
const Payroll = require('../../models/Payroll');
const { fail } = require('../hr/access');
const { keyOf, monthlyTax } = require('./tax');
const { settingsFor } = require('./settings');
const { isSignedOff, syncOpenPayrollRuns, takenOff } = require('./sheets');

const OPEN = { payroll: null, settlement: null };
const waitingAdjustments = (filter) => PayAdjustment.find({ ...filter, ...OPEN }).sort('createdAt').lean();
const earned = (row) => ['baseSalary', 'allowance', 'bonus', 'overtime', 'arrears'].reduce((s, k) => s + Number(row[k] || 0), 0);

// Adds one correction to a salary, with the income tax it adds or saves. Returns the changed fields, or
// null when the salary is too small to take the money back from.
function withAdjustment(row, { side, amount, currency }, { settings, employee }) {
  const change = side === 'add' ? amount : -amount;
  const next = { arrears: Number(row.arrears || 0), recovery: Number(row.recovery || 0), tax: Number(row.tax || 0) };
  next[side === 'add' ? 'arrears' : 'recovery'] += amount;
  if (currency === 'PKR' && employee.basicSalary) {
    const regular = employee.basicSalary;
    const at = { regular, month: row.month, joined: keyOf(employee.dateOfJoining) };
    const extra = earned(row) - Number(row.deductions || 0) - Number(row.recovery || 0) - regular;
    next.tax = Math.max(0, next.tax + monthlyTax(settings, { ...at, extra: extra + change }) - monthlyTax(settings, { ...at, extra }));
  }
  const after = { ...row, ...next };
  return earned(after) >= takenOff(after) ? next : null;
}

const claim = async (id, payroll) => (await PayAdjustment.updateOne({ _id: id, ...OPEN }, { $set: { payroll } })).modifiedCount === 1;
const release = (filter) => PayAdjustment.updateMany(filter, { $set: { payroll: null } });

async function openSalary(adjustment) {
  const { owner, employee, month, currency } = adjustment;
  const rows = await Payroll.find({ owner, employee, currency, month: { $gte: month }, status: { $ne: 'paid' } }).sort('month');
  for (const row of rows) {
    if (!(await isSignedOff(row._id, owner)) && !(await MonthClose.exists({ owner, month: row.month, status: 'closed' }))) return row;
  }
  return null;
}

// Puts a correction on a salary that is open now. Returns that salary's month, or null when it has to wait.
async function place(adjustment, user) {
  const row = await openSalary(adjustment);
  if (!row) return null;
  const [settings, employee] = await Promise.all([settingsFor(adjustment.owner), Employee.findById(adjustment.employee).lean()]);
  const change = employee && withAdjustment(row.toObject(), adjustment, { settings, employee });
  if (!change || !(await claim(adjustment._id, row._id))) return null;
  try {
    await row.set(change).save();
  } catch (err) {
    await release({ _id: adjustment._id });
    throw err;
  }
  await syncOpenPayrollRuns(adjustment.owner, row.month, user._id);
  return row.month;
}

async function placeWaiting(owner, employee, user) {
  if (!employee) return;
  for (const adjustment of await waitingAdjustments({ owner, employee })) await place(adjustment, user);
}

const readAmount = (value) => {
  const amount = Math.round(Number(value));
  if (!Number.isFinite(amount) || amount < 1 || amount > 1e9) throw fail(400, 'Enter an amount.');
  return amount;
};

module.exports = { claim, place, placeWaiting, readAmount, release, waitingAdjustments, withAdjustment };
