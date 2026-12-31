// The money clients still have to pay, each amount once: a payment of a project, an invoice, or a payment that waits
// for confirmation. `day` is when it can be expected in the bank, or null when nobody can say.
const Invoice = require('../../models/Invoice');
const Payment = require('../../models/Payment');
const Project = require('../../models/Project');
const { withPayments } = require('../accounts/invoices');
const { paymentNet } = require('../accounts/ledger');
const { OTHER_DAYS, RULES, stagesOf } = require('../bd/stages');
const { addDays, todayKey } = require('../calendar');
const { convert } = require('../currency');
const { companyMembers } = require('../projects/access');

// Late money is expected in two weeks: it is still owed, but nobody knows the day.
const LATE_DAYS = 14;
const keyOf = (date) => new Date(date).toISOString().slice(0, 10);
const idOf = (x) => String(x?._id || x);
const clientOf = (project) => String(project?.clientName || '').replace(/\s+/g, ' ').trim() || project?.name || 'Unknown client';

async function receivables(owner, rate) {
  const today = todayKey();
  const pkr = (amount, currency) => convert(amount, currency || 'USD', 'PKR', rate);
  const projects = await Project.find({ user: { $in: await companyMembers(owner) } }).select('name clientName platform status type fixedAmount currency serviceFeePercent completionPercent').lean();
  const live = projects.filter((p) => p.status !== 'cancelled');
  const [stages, invoices, pending, received] = await Promise.all([
    stagesOf(owner, live.map((p) => p._id)),
    Invoice.find({ owner, status: 'sent' }).lean().then((rows) => withPayments(owner, rows)),
    Payment.find({ project: { $in: live.map((p) => p._id) }, status: 'pending' }).lean(),
    Payment.aggregate([{ $match: { project: { $in: live.map((p) => p._id) }, status: 'received' } }, { $group: { _id: { project: '$project', currency: '$currency' }, amount: { $sum: '$amount' } } }]),
  ]);
  const byId = new Map(live.map((p) => [idOf(p), p]));
  const rows = [];
  const add = (projectId, what, amount, day, { late = false, state, href } = {}) => {
    const project = byId.get(idOf(projectId));
    if (!project || amount < 1) return;
    rows.push({ project: project.name, projectId: project._id, client: clientOf(project), what, amount: Math.round(amount), day: day && (day < today ? addDays(today, late ? LATE_DAYS : 0) : day), late, state, href: href || `/dashboard/projects/${project._id}` });
  };

  const open = stages.filter((s) => s.state !== 'paid');
  const viaStage = { invoice: new Set(open.filter((s) => s.invoice).map((s) => idOf(s.invoice))), payment: new Set(open.filter((s) => s.payment).map((s) => idOf(s.payment))) };
  open.forEach((s) => {
    const project = byId.get(idOf(s.project));
    if (!project) return;
    const { review, hold } = RULES[project.platform] || { review: OTHER_DAYS, hold: 0 };
    const afterFee = (amount) => amount * (1 - (project.serviceFeePercent || 0) / 100);
    if (s.state === 'clearing') return add(project, s.title, pkr(paymentNet(s.payment), s.payment.currency), s.clearsOn || keyOf(s.payment.date), { state: 'clearing' });
    const amount = pkr(afterFee(s.invoice ? s.invoice.left : s.amount), s.currency);
    if (s.state === 'requested') return add(project, s.title, amount, s.late ? s.expectedOn : addDays(s.expectedOn, hold), { late: s.late, state: 'asked' });
    if (s.state === 'ready') return add(project, s.title, amount, addDays(today, review + hold), { state: 'to_ask' });
    // Work that is not finished: no sooner than when it is due, and never before today.
    return add(project, s.title, amount, s.due ? addDays(s.due < today ? addDays(today, LATE_DAYS) : s.due, review + hold) : null, { state: 'planned' });
  });
  invoices.filter((i) => i.left > 0 && !viaStage.invoice.has(idOf(i))).forEach((i) => add(i.project, i.number, pkr(i.left, i.currency), i.dueDate, { late: i.dueDate < today, state: 'asked', href: `/accounts?tab=invoices&open=${i._id}` }));
  const counted = new Set(invoices.filter((i) => i.left > 0).map(idOf));
  pending.filter((p) => !viaStage.payment.has(idOf(p)) && !(p.invoice && counted.has(idOf(p.invoice)))).forEach((p) => add(p.project, p.note || 'Payment', pkr(paymentNet(p), p.currency), keyOf(p.date), { late: keyOf(p.date) < today, state: 'clearing' }));

  // Part of a fixed price that nobody has planned a payment for.
  live.filter((p) => p.status === 'active' && p.type === 'fixed' && p.fixedAmount > 0).forEach((p) => {
    const paid = received.filter((r) => idOf(r._id.project) === idOf(p)).reduce((s, r) => s + pkr(r.amount, r._id.currency), 0);
    const share = 1 - (p.serviceFeePercent || 0) / 100;
    const planned = rows.filter((r) => idOf(r.projectId) === idOf(p)).reduce((s, r) => s + r.amount, 0);
    const left = (pkr(p.fixedAmount, p.currency) - paid) * share - planned;
    // Small differences come from fees and the exchange rate.
    if (left > pkr(p.fixedAmount, p.currency) * 0.02) add(p, 'No payment planned', left, null, { state: 'unplanned' });
  });
  return { rows, projects, clientOf };
}

module.exports = { clientOf, receivables };
