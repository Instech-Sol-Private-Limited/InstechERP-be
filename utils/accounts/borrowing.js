// What the company still owes on its loans, and when.
const CompanyLoan = require('../../models/CompanyLoan');
const MoneyTransfer = require('../../models/MoneyTransfer');
const { addMonths, todayKey } = require('../calendar');
const { cents } = require('./ledger');
const { nextDue } = require('./taxes');

const interestOf = (left, rate) => cents((left * (rate || 0)) / 1200);
const following = (due, day) => nextDue({ every: 'month', due, day });

// The payments still to come: [{ due, principal, interest, left }]. A loan without dates has none.
function schedule({ plan, instalment, rate, dueOn, dueDay }, left) {
  if (!dueOn || left <= 0 || plan === 'open') return [];
  if (plan === 'once') return [{ due: dueOn, principal: left, interest: 0, left: 0 }];
  const list = [];
  let due = dueOn;
  let rest = left;
  while (rest > 0 && list.length < 600) {
    const interest = interestOf(rest, rate);
    const principal = cents(Math.min(rest, instalment - interest));
    if (principal <= 0) break;
    rest = cents(rest - principal);
    list.push({ due, principal, interest, left: rest });
    due = following(due, dueDay);
  }
  return list;
}

// Loans whose money is in, with their payments up to `until` and what was left on that day.
async function borrowedOf(owner, { until = todayKey() } = {}) {
  const loans = await CompanyLoan.find({ owner, status: 'active', startedOn: { $lte: until } }).sort('startedOn').lean();
  const moves = await MoneyTransfer.find({ owner, borrowed: { $in: loans.map((l) => l._id) }, from: { $ne: null } }).populate('from', 'name').populate('createdBy', 'name').sort('date createdAt').lean();
  return loans.map((l) => {
    const mine = moves.filter((m) => String(m.borrowed) === String(l._id));
    const payments = mine.filter((m) => m.date <= until);
    const later = mine.find((m) => m.date > until);
    const left = cents(Math.max(l.amount - payments.reduce((s, m) => s + m.value, 0), 0));
    const dueOn = later ? later.dueBefore : l.dueOn;
    const coming = schedule({ ...l, dueOn }, left);
    // Without a date it can be asked back any day, so all of it counts as due within a year.
    const year = addMonths(until, 12);
    const soon = coming.length ? Math.min(left, cents(coming.filter((c) => c.due <= year).reduce((s, c) => s + c.principal, 0))) : left;
    return { ...l, payments, left, dueOn: left > 0 && l.plan !== 'open' ? dueOn : null, late: left > 0 && l.plan !== 'open' && !!dueOn && dueOn < until, coming, soon };
  });
}

module.exports = { borrowedOf, following, interestOf, schedule };
