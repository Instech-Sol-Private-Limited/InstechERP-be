// Salary sheets: whether a salary is signed off, and keeping the totals of an open sheet right.
const Payroll = require('../../models/Payroll');
const PayrollRun = require('../../models/PayrollRun');
const { getCurrencySetting, toPKR } = require('../currency');

const isSignedOff = (payrollId, owner) => PayrollRun.exists({ owner, payrolls: payrollId, status: { $in: ['approved', 'paid'] } });
const takenOff = (p) => ['deductions', 'advance', 'loanDeduction', 'tax', 'eobi', 'recovery'].reduce((s, k) => s + Number(p[k] || 0), 0);

async function syncOpenPayrollRuns(owner, month, byUserId) {
  if (!month) return;
  const setting = await getCurrencySetting(owner);
  const rate = setting.usdToPkrRate || 280;
  const payrolls = await Payroll.find({ owner, month }).lean();
  const total = (value) => payrolls.reduce((sum, p) => sum + toPKR(value(p) || 0, p.currency || 'PKR', rate), 0);
  await PayrollRun.updateMany(
    { owner, month, status: { $in: ['draft', 'submitted', 'under_review', 'amendment_requested'] } },
    {
      $set: { payrolls: payrolls.map((p) => p._id), employeeCount: payrolls.length, grossTotal: total((p) => p.grossSalary), netTotal: total((p) => p.netSalary), deductionsTotal: total(takenOff), currency: 'PKR', updatedAt: new Date() },
      $push: { history: { action: 'salary_sheet_synced', by: byUserId, comment: 'Payroll rows changed and salary request totals were refreshed automatically.' } },
    }
  );
}

module.exports = { isSignedOff, syncOpenPayrollRuns, takenOff };
