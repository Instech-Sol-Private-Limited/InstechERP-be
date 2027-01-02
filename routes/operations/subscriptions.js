// Software, domains, internet and everything else that is paid for again and again.
const express = require('express');
const Employee = require('../../models/Employee');
const Repeat = require('../../models/Repeat');
const Subscription = require('../../models/Subscription');
const User = require('../../models/User');
const { protect } = require('../../middleware/auth');
const { runsAccounts } = require('../../utils/accounts/access');
const { addMonths, isDateKey, todayKey } = require('../../utils/calendar');
const { readLink } = require('../../utils/links');
const { fail, operationsOnly, pick, route, same } = require('../../utils/operations/access');
const { isEmployee, subscriptionsOf } = require('../../utils/operations/subscriptions');
const { STAFF_ROLES } = require('../../utils/roles');

const router = express.Router();
router.use(protect, operationsOnly);

const FIELDS = ['name', 'kind', 'provider', 'purpose', 'amount', 'currency', 'everyMonths', 'renewsOn', 'renewsItself', 'noticeDays', 'seats', 'loginAt', 'note'];
const staffOf = (owner) => User.find({ $or: [{ _id: owner }, { companyOwner: owner, role: { $in: STAFF_ROLES } }], status: 'active' }).select('name').sort('name').lean();
// Only Accounts and the people with full access know the bills.
const billsFor = (req) => (runsAccounts(req.user) ? Repeat.find({ owner: req.companyOwnerId, kind: 'bill' }).select('name').sort('name').lean() : []);

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const [rows, people, staff, bills] = await Promise.all([subscriptionsOf(owner), Employee.find({ owner, status: 'active' }).select('employeeName department').sort('employeeName').lean(), staffOf(owner), billsFor(req)]);
  return { rows, people, staff, bills };
}));

async function read(req, sub) {
  const owner = req.companyOwnerId;
  sub.set(pick(req.body, FIELDS));
  if (!isDateKey(sub.renewsOn)) throw fail(400, 'Choose when it renews.');
  if (req.body.link !== undefined) sub.link = readLink(req.body.link);
  if (req.body.responsible !== undefined) {
    if (req.body.responsible && !(await staffOf(owner)).some((u) => same(u, req.body.responsible))) throw fail(400, 'Choose somebody from the list who looks after it.');
    sub.responsible = req.body.responsible || null;
  }
  if (req.body.people !== undefined) {
    const ids = [...new Set([].concat(req.body.people).map(String))];
    const known = await isEmployee(owner, ids.filter((id) => /^[a-f\d]{24}$/i.test(id)));
    if (known.length !== ids.length) throw fail(400, 'Choose people from the list.');
    sub.people = ids;
  }
  if (req.body.repeat !== undefined && !same(req.body.repeat, sub.repeat) && runsAccounts(req.user)) {
    if (req.body.repeat && !(await Repeat.exists({ _id: req.body.repeat, owner, kind: 'bill' }))) throw fail(400, 'This bill does not repeat any more.');
    sub.repeat = req.body.repeat || null;
  }
  if (sub.seats && sub.people.length > sub.seats) throw fail(400, `You pay for ${sub.seats}, but ${sub.people.length} people are chosen.`);
  return sub.save();
}

const find = async (req) => {
  const sub = await Subscription.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!sub) throw fail(404, 'This subscription is not on the list any more.');
  return sub;
};

router.post('/', route(async (req) => ({ _id: (await read(req, new Subscription({ owner: req.companyOwnerId })))._id }), 201));
router.patch('/:id', route(async (req) => { await read(req, await find(req)); return null; }));
router.delete('/:id', route(async (req) => { await (await find(req)).deleteOne(); return null; }));

// One that does not renew itself was paid again.
router.post('/:id/renewed', route(async (req) => {
  const sub = await find(req);
  const [{ next, everyMonths, ended }] = await subscriptionsOf(req.companyOwnerId, { _id: sub._id });
  if (ended) throw fail(409, 'This has ended. Start it again first.');
  const until = req.body.until || addMonths(next, everyMonths);
  if (!isDateKey(until) || until <= next) throw fail(400, 'Choose a later day than the one it has now.');
  sub.renewsOn = until;
  await sub.save();
  return null;
}));

router.post('/:id/end', route(async (req) => {
  const sub = await find(req);
  const day = req.body.day || todayKey();
  if (!isDateKey(day)) throw fail(400, 'Choose the last day.');
  sub.endedOn = day;
  await sub.save();
  return null;
}));

router.post('/:id/resume', route(async (req) => {
  const sub = await find(req);
  if (!sub.endedOn) throw fail(409, 'This is running already.');
  if (!isDateKey(req.body.renewsOn) || req.body.renewsOn < todayKey()) throw fail(400, 'Choose when it renews, from today on.');
  sub.set({ endedOn: null, renewsOn: req.body.renewsOn });
  await sub.save();
  return null;
}));

// The ones who left no longer have access.
router.post('/:id/clear', route(async (req) => {
  const sub = await find(req);
  const gone = await Employee.find({ _id: { $in: sub.people }, status: { $ne: 'active' } }).distinct('_id');
  if (!gone.length) throw fail(409, 'Nobody on it has left.');
  sub.people = sub.people.filter((p) => !gone.some((g) => same(g, p)));
  await sub.save();
  return null;
}));

module.exports = router;
