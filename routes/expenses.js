const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Expense = require('../models/Expense');
const Payroll = require('../models/Payroll');
const { protect, requirePermission } = require('../middleware/auth');
const { getCurrencySetting, toPKR, toUSD, normalizeCurrency } = require('../utils/currency');
const { canSeeSalaries, visibleExpenses } = require('../utils/salaryAccess');
const { containsText } = require('../utils/query');
const { runsAccounts } = require('../utils/accounts/access');
const { readAccount } = require('../utils/accounts/ledger');
const { noteDoubleLater } = require('../utils/accounts/looks');
const { assertOpen } = require('../utils/accounts/periods');

router.use(protect, requirePermission('expenses'));

const checkCategory = (req, res, next) => {
  if (req.body.category === 'salary' && !canSeeSalaries(req.user)) return res.status(403).json({ success: false, message: 'Only HR, the accountant and the Super Admin can record salary expenses.' });
  next();
};

const FIELDS = ['title','category','amount','currency','date','paidBy','paymentMethod','vendor','status','note','link'];
const ORIGINS = { staff_loan: 'an advance or loan', settlement: 'a final settlement', tax_deposit: 'a tax deposit', connects: 'a connects purchase', company_loan: 'a payment on a company loan' };
// Why this expense cannot be changed here, if it cannot.
function locked(expense, body) {
  if (expense.origin) return `This expense comes from ${ORIGINS[expense.origin]}. Change it there, under Accounts.`;
  const approval = expense.approval?.status || 'none';
  const changes = (keys) => keys.some((k) => body[k] !== undefined && String(body[k] ?? '') !== String(expense[k] ?? ''));
  if (['waiting', 'rejected'].includes(approval) && body.status === 'paid') return 'This bill has not been approved yet.';
  if (approval !== 'none' && changes(['amount', 'currency', 'vendor'])) return 'This bill went through approval. Change it under Accounts, Bills.';
  return null;
}

router.get('/', async (req, res, next) => {
  try {
    const { category, status, month, year, weekStart, q, sort = '-date', page = 1, limit = 100 } = req.query;
    const filter = { owner: req.companyOwnerId, ...visibleExpenses(req.user) };
    if (category) filter.category = category;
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
    if (q) filter.$or = [{ title: containsText(q) }, { vendor: containsText(q) }, { note: containsText(q) }];
    const skip = (Number(page) - 1) * Number(limit);
    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const [expenses, total] = await Promise.all([
      Expense.find(filter).populate('createdBy', 'name role').sort(sort).skip(skip).limit(Number(limit)).lean(),
      Expense.countDocuments(filter),
    ]);
    res.json({ success: true, data: expenses.map(e => ({ ...e, currency: normalizeCurrency(e.currency, 'PKR'), amountUSD: toUSD(e.amount, e.currency || 'PKR', rate), amountPKR: toPKR(e.amount, e.currency || 'PKR', rate) })), currencySettings: setting, pagination: { total, page: Number(page), limit: Number(limit), pages: Math.ceil(total / Number(limit)) } });
  } catch (err) { next(err); }
});

router.get('/stats', async (req, res, next) => {
  try {
    const setting = await getCurrencySetting(req.companyOwnerId);
    const rate = setting.usdToPkrRate || 280;
    const [expenses, payrolls] = await Promise.all([
      Expense.find({ owner: req.companyOwnerId, ...visibleExpenses(req.user) }).lean(),
      canSeeSalaries(req.user) ? Payroll.find({ owner: req.companyOwnerId }).lean() : [],
    ]);
    const paidExpenses = expenses.filter((e) => e.status !== 'pending');
    const totalExpenses = paidExpenses.reduce((s, e) => s + toPKR(e.amount || 0, e.currency || 'PKR', rate), 0);
    const pendingExpenses = expenses.filter((e) => e.status === 'pending').reduce((s, e) => s + toPKR(e.amount || 0, e.currency || 'PKR', rate), 0);
    const totalPayroll = payrolls.filter((p) => p.status === 'paid').reduce((s, p) => s + toPKR(p.netSalary || 0, p.currency || 'PKR', rate), 0);
    const pendingPayroll = payrolls.filter((p) => p.status === 'pending').reduce((s, p) => s + toPKR(p.netSalary || 0, p.currency || 'PKR', rate), 0);
    const categoryMap = {};
    paidExpenses.forEach((e) => { categoryMap[e.category] = (categoryMap[e.category] || 0) + toPKR(e.amount || 0, e.currency || 'PKR', rate); });
    const monthMap = {};
    paidExpenses.forEach((e) => {
      const d = new Date(e.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap[key] = (monthMap[key] || 0) + toPKR(e.amount || 0, e.currency || 'PKR', rate);
    });
    res.json({ success: true, data: { salariesHidden: !canSeeSalaries(req.user), totalExpenses, pendingExpenses, totalPayroll, pendingPayroll, categoryBreakdown: Object.entries(categoryMap).map(([category, amount]) => ({ category, amount })), monthlyExpenses: Object.entries(monthMap).sort(([a], [b]) => a.localeCompare(b)).map(([month, amount]) => ({ month, amount })) } });
  } catch (err) { next(err); }
});

router.post('/', checkCategory, [
  body('title').trim().notEmpty().withMessage('Title is required'),
  body('amount').isFloat({ min: 0 }).withMessage('Amount must be positive'),
  body('category').optional().isIn(['software','office','salary','marketing','internet','equipment','tax','travel','utilities','rent','maintenance','other']),
  body('status').optional().isIn(['paid','pending']),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const data = Object.fromEntries(FIELDS.filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]]));
    await assertOpen(req.companyOwnerId, data.date ? new Date(data.date) : new Date());
    const currency = normalizeCurrency(req.body.currency, 'PKR');
    // Accounts can say right away where the money came from. Anyone else leaves that to them.
    const where = runsAccounts(req.user) && data.status !== 'pending' ? await readAccount(req.companyOwnerId, req.body, currency) : {};
    const expense = await Expense.create({ ...data, ...where, currency, owner: req.companyOwnerId, createdBy: req.user._id, amount: Number(req.body.amount) });
    noteDoubleLater(expense, req.user, req.body.sure === true && runsAccounts(req.user));
    res.status(201).json({ success: true, data: expense });
  } catch (err) { next(err); }
});

router.patch('/:id', checkCategory, async (req, res, next) => {
  try {
    const updates = {};
    FIELDS.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });
    if (updates.currency !== undefined) updates.currency = normalizeCurrency(updates.currency, 'PKR');
    if (updates.amount !== undefined) updates.amount = Number(updates.amount);
    const mine = { _id: req.params.id, owner: req.companyOwnerId, ...visibleExpenses(req.user) };
    const before = await Expense.findOne(mine).lean();
    if (!before) return res.status(404).json({ success: false, message: 'Expense not found.' });
    const why = locked(before, updates);
    if (why) return res.status(409).json({ success: false, message: why });
    await assertOpen(req.companyOwnerId, before.date, before.paidOn, updates.date && new Date(updates.date));
    // The amount on the account was typed for the old amount.
    if (before.accountAmount !== null && before.accountAmount !== undefined && (updates.amount !== undefined || updates.currency !== undefined)) Object.assign(updates, { account: null, accountAmount: null });
    if (updates.status === 'pending' && before.status === 'paid') Object.assign(updates, { paidOn: null, taxWithheld: 0, account: null, accountAmount: null });
    if (runsAccounts(req.user) && req.body.account !== undefined && (updates.status || before.status) === 'paid') Object.assign(updates, await readAccount(req.companyOwnerId, req.body, updates.currency || before.currency || 'PKR'));
    const expense = await Expense.findOneAndUpdate(mine, updates, { new: true, runValidators: true });
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found.' });
    res.json({ success: true, data: expense });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const mine = { _id: req.params.id, owner: req.companyOwnerId, ...visibleExpenses(req.user) };
    const before = await Expense.findOne(mine).lean();
    if (before?.origin) return res.status(409).json({ success: false, message: locked(before, {}) });
    if (before) await assertOpen(req.companyOwnerId, before.date, before.paidOn);
    const expense = await Expense.findOneAndDelete(mine);
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found.' });
    res.json({ success: true, message: 'Expense deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
