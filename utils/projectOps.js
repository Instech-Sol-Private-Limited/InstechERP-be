const mongoose = require('mongoose');
const Project = require('../models/Project');
const TimeLog = require('../models/TimeLog');
const ProjectAssignment = require('../models/ProjectAssignment');
const Payment = require('../models/Payment');
const { getCurrencySetting, normalizeCurrency, toPKR, toUSD, convert } = require('./currency');

async function recalcProjectDelivery(projectId) {
  if (!projectId || !mongoose.Types.ObjectId.isValid(String(projectId))) return;
  const logs = await TimeLog.find({ project: projectId }).select('hours date createdAt').lean();
  const operationalHours = logs.reduce((sum, log) => sum + (Number(log.hours) || 0), 0);
  const lastLogDate = logs
    .map((log) => new Date(log.date || log.createdAt || Date.now()))
    .sort((a, b) => b - a)[0] || null;
  const activeResourceCount = await ProjectAssignment.distinct('employee', { project: projectId, status: 'active' }).then((ids) => ids.length).catch(() => 0);
  await Project.findByIdAndUpdate(projectId, {
    operationalHours,
    taskUpdateCount: logs.length,
    activeResourceCount,
    lastActivityAt: lastLogDate || new Date(),
  });
}

async function recalcPaymentCumulative(projectId, ownerId) {
  if (!projectId || !mongoose.Types.ObjectId.isValid(String(projectId))) return;
  const project = await Project.findById(projectId).lean();
  if (!project) return;
  const setting = await getCurrencySetting(ownerId || project.user);
  const rate = setting.usdToPkrRate || 280;
  const projectCurrency = normalizeCurrency(project.currency, project.platform === 'direct' ? 'PKR' : 'USD');
  const payments = await Payment.find({ project: projectId }).sort('date createdAt');
  let runningProjectCurrency = 0;
  for (const p of payments) {
    const paymentCurrency = normalizeCurrency(p.currency, projectCurrency);
    runningProjectCurrency += convert(p.amount || 0, paymentCurrency, projectCurrency, rate);
    p.cumulativeTotal = runningProjectCurrency;
    p.exchangeRateSnapshot = p.exchangeRateSnapshot || rate;
    await p.save({ validateBeforeSave: false });
  }
}

async function recalcProjectFinancials(projectId, ownerId) {
  if (!projectId || !mongoose.Types.ObjectId.isValid(String(projectId))) return;
  const project = await Project.findById(projectId).lean();
  if (!project) return;
  const setting = await getCurrencySetting(ownerId || project.user);
  const rate = setting.usdToPkrRate || 280;
  const projectCurrency = normalizeCurrency(project.currency, project.platform === 'direct' ? 'PKR' : 'USD');
  // Pending payments are not income yet; the dashboard leaves them out too.
  const payments = await Payment.find({ project: projectId, status: { $ne: 'pending' } }).lean();
  const projectAmount = (field, fallback = 0) => payments.reduce((sum, p) => {
    const value = field === 'netAmount' ? (p.netAmount ?? Math.max((p.amount || 0) - (p.feeAmount || 0) - (p.taxAmount || 0), 0)) : (p[field] ?? fallback);
    return sum + convert(value || 0, normalizeCurrency(p.currency, projectCurrency), projectCurrency, rate);
  }, 0);
  const totalEarned = projectAmount('amount');
  const totalFees = projectAmount('feeAmount');
  const netEarned = projectAmount('netAmount');
  const totalHours = payments.reduce((sum, p) => sum + (Number(p.hours) || 0), 0);
  await Project.findByIdAndUpdate(projectId, {
    currency: projectCurrency,
    totalEarned,
    totalFees,
    netEarned,
    totalHours,
    totalEarnedUSD: toUSD(totalEarned, projectCurrency, rate),
    totalEarnedPKR: toPKR(totalEarned, projectCurrency, rate),
    netEarnedUSD: toUSD(netEarned, projectCurrency, rate),
    netEarnedPKR: toPKR(netEarned, projectCurrency, rate),
  });
  await recalcPaymentCumulative(projectId, ownerId || project.user);
}

module.exports = { recalcProjectDelivery, recalcPaymentCumulative, recalcProjectFinancials };
