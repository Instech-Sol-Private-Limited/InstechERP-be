// What Operations has to look at today, with its figures.
const express = require('express');
const DeskRequest = require('../../models/DeskRequest');
const { protect } = require('../../middleware/auth');
const { addDays, todayKey } = require('../../utils/calendar');
const { operationsOnly, route } = require('../../utils/operations/access');
const { PAGE, TO_BUY, approvedAt, buyingOf } = require('../../utils/operations/buying');
const { equipmentOf } = require('../../utils/operations/equipment');
const { subscriptionsOf } = require('../../utils/operations/subscriptions');

const router = express.Router();
router.use(protect, operationsOnly);

const HELP = '/operations?tab=help';
const EQUIPMENT = '/operations?tab=equipment';
const SUBSCRIPTIONS = '/operations?tab=subscriptions';
const names = (people) => people.map((p) => p.employeeName).join(', ');

router.get('/', route(async (req) => {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const soon = addDays(today, 30);
  const [open, done, buying, equipment, all] = await Promise.all([
    DeskRequest.find({ owner, desk: 'operations', status: { $in: ['with_staff', 'with_employee'] } }).populate('employee', 'employeeName').sort('-urgent createdAt').lean(),
    DeskRequest.find({ owner, desk: 'operations', status: 'done', closedAt: { $gte: new Date(Date.now() - 30 * 86400000) } }).select('createdAt closedAt').lean(),
    buyingOf(owner, TO_BUY),
    equipmentOf(owner),
    subscriptionsOf(owner),
  ]);
  const help = open.filter((r) => r.status === 'with_staff');
  const running = all.filter((s) => !s.ended);
  const here = equipment.filter((e) => e.state !== 'gone');
  const item = (title, detail, href, more) => ({ title, detail, href, ...more });
  // The most urgent first. An urgent request is never mixed in with the rest.
  const attention = [
    ...help.map((r) => item(r.title, `Asked by ${r.employee?.employeeName || 'a former employee'}`, HELP, { at: r.createdAt, late: r.createdAt < new Date(Date.now() - 2 * 86400000), first: r.urgent, mark: r.urgent && 'Urgent' })),
    ...running.filter((s) => s.left.length).map((s) => item(`Take away access to ${s.name}`, `${names(s.left)} left the company`, `${SUBSCRIPTIONS}&open=${s._id}`, { first: true, mark: 'Urgent' })),
    ...here.filter((e) => e.holder && e.holder.status !== 'active').map((e) => item(`Get back: ${e.name}`, `${e.holder.employeeName} left and still has it`, `${EQUIPMENT}&open=${e._id}`, { first: true, mark: 'Get it back' })),
    ...running.filter((s) => s.over).map((s) => item(`${s.name} has run out`, 'Renew it or end it, it was paid until', `${SUBSCRIPTIONS}&open=${s._id}`, { day: s.next, late: true })),
    ...running.filter((s) => !s.over && s.decideBy >= today && s.decideBy <= addDays(today, 14)).map((s) => item(`Keep ${s.name}?`, s.renewsItself ? 'It renews by itself. Cancel by' : 'Pay for it again by', `${SUBSCRIPTIONS}&open=${s._id}`, { day: s.decideBy })),
    ...buying.filter((r) => r.buy.state === 'open').map((r) => item(`Buy: ${r.title}`, `For ${r.requesterName}, approved`, PAGE, { at: approvedAt(r), late: approvedAt(r) < new Date(Date.now() - 3 * 86400000) })),
    ...buying.filter((r) => r.buy.state === 'ordered' && r.buy.expectedOn && r.buy.expectedOn < today).map((r) => item(`Not here yet: ${r.title}`, 'It should have arrived on', PAGE, { day: r.buy.expectedOn, late: true })),
    ...here.filter((e) => e.serviceOn && e.serviceOn <= addDays(today, 7)).map((e) => item(`Service: ${e.name}`, 'Due on', `${EQUIPMENT}&open=${e._id}`, { day: e.serviceOn, late: e.serviceOn < today })),
    ...here.filter((e) => e.warrantyUntil && e.warrantyUntil >= today && e.warrantyUntil <= soon).map((e) => item(`Warranty ends: ${e.name}`, 'Check it before', `${EQUIPMENT}&open=${e._id}`, { day: e.warrantyUntil })),
  ].sort((a, b) => !!b.first - !!a.first || !!b.late - !!a.late || (a.day || '').localeCompare(b.day || '')).map(({ first, ...i }) => i);
  const hours = done.map((r) => (r.closedAt - r.createdAt) / 3600000);
  const count = (state) => here.filter((e) => e.state === state).length;
  return {
    attention,
    figures: {
      help: open.length, urgent: open.filter((r) => r.urgent).length, done: done.length, hours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
      toBuy: buying.filter((r) => r.buy.state === 'open').length, coming: buying.filter((r) => r.buy.state === 'ordered').length,
      equipment: here.length, given: here.filter((e) => e.holder).length, spare: count('spare'), repair: count('repair'),
      subscriptions: running.length, monthly: running.reduce((sum, s) => sum + s.monthly, 0), unused: running.filter((s) => s.free).map((s) => ({ _id: s._id, name: s.name, free: s.free, monthly: Math.round((s.monthly / s.seats) * s.free) })),
    },
    renewals: running.filter((s) => s.next >= today).sort((a, b) => a.next.localeCompare(b.next)).slice(0, 8).map(({ _id, name, next, renewsItself, amount, currency, monthly }) => ({ _id, name, next, renewsItself, amount, currency, monthly })),
  };
}));

module.exports = router;
