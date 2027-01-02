// What Operations offers to automations: help that waits, things to buy, renewals, warranties, service and people who left.
const DeskRequest = require('../../models/DeskRequest');
const Equipment = require('../../models/Equipment');
const { todayKey } = require('../../utils/calendar');
const { TO_BUY, approvedAt, buyingOf } = require('../../utils/operations/buying');
const { subscriptionsOf } = require('../../utils/operations/subscriptions');

const date = (key, label) => ({ key, label, type: 'date' });
const text = (key, label) => ({ key, label, type: 'text' });
const OTHERS = { hr: '', accountant: '', project_manager: '', bd_manager: '' };
const on = (tab) => ({ group: 'Operations', about: 'none', link: `/operations?tab=${tab}`, roleLinks: OTHERS, kind: 'date' });
const HELP = { ...on('help'), recordLabel: 'Request' };
const BUYING = { ...on('buying'), recordLabel: 'What is bought', people: [{ key: 'requester', label: 'Whoever asked for it' }] };
const EQUIPMENT = { ...on('equipment'), recordLabel: 'Equipment' };
const SUBSCRIPTION = { ...on('subscriptions'), recordLabel: 'Subscription', people: [{ key: 'responsible', label: 'Whoever looks after it' }] };

const subscription = (s, data) => ({ record: { kind: 'subscription', id: s._id, label: s.name, link: `/operations?tab=subscriptions&open=${s._id}` }, data: { provider: s.provider, renewsOn: s.next, decideBy: s.decideBy, renewsItself: s.renewsItself ? 'yes' : 'no', ...data }, people: { responsible: s.responsible?._id } });
const running = async (owner) => (await subscriptionsOf(owner, { endedOn: null })).filter((s) => !s.ended);
const buying = (r) => ({ record: { kind: 'buying', id: r._id, label: r.title }, data: { requesterName: r.requesterName, expectedOn: r.buy.expectedOn }, people: { requester: r.requestedBy?._id } });
const things = async (owner, filter) => (await Equipment.find({ owner, goneOn: null, ...filter }).lean()).map((e) => ({ record: { kind: 'equipment', id: e._id, label: e.name, link: `/operations?tab=equipment&open=${e._id}` }, data: { tag: e.tag, day: e.warrantyUntil } }));

const TEAM = ['role:operations_manager', 'role:admin'];
const notify = (to, title, message = '') => ({ action: 'notify', config: { to, title, message } });
const task = (to, title, details, dueInDays) => ({ action: 'task', config: { to, title, details, dueInDays } });

module.exports = {
  triggers: [
    { ...HELP, key: 'operations.help.open', afterOnly: true, label: 'A request to Operations has no answer', fields: [text('employeeName', 'Who asked')], find: async ({ owner, day }) => (await DeskRequest.find({ owner, desk: 'operations', status: 'with_staff' }).populate('employee', 'employeeName').lean()).filter((r) => todayKey(r.updatedAt) === day).map((r) => ({ record: { kind: 'desk', id: r._id, label: r.title }, data: { employeeName: r.employee?.employeeName } })) },
    { ...BUYING, key: 'operations.buying.open', afterOnly: true, label: 'Something approved is not ordered', fields: [text('requesterName', 'Who asked')], find: async ({ owner, day }) => (await buyingOf(owner, TO_BUY)).filter((r) => r.buy.state === 'open' && todayKey(approvedAt(r)) === day).map(buying) },
    { ...BUYING, key: 'operations.buying.expected', label: 'An order should arrive', fields: [text('requesterName', 'Who asked'), date('expectedOn', 'Should arrive on')], find: async ({ owner, day }) => (await buyingOf(owner, { 'buy.state': 'ordered', 'buy.expectedOn': day })).map(buying) },
    { ...SUBSCRIPTION, key: 'operations.subscription.decide', label: 'The last day to cancel or renew a subscription', fields: [text('provider', 'Provider'), date('renewsOn', 'Renews on'), date('decideBy', 'Decide by'), { key: 'renewsItself', label: 'Renews by itself', type: 'choice', options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] }], find: async ({ owner, day }) => (await running(owner)).filter((s) => s.decideBy === day).map((s) => subscription(s)) },
    { ...SUBSCRIPTION, key: 'operations.access.left', afterOnly: true, label: 'Somebody who left still has access', fields: [text('who', 'Who left')], find: async ({ owner, day }) => (await running(owner)).flatMap((s) => { const gone = s.left.filter((p) => p.lastWorkingDay && todayKey(p.lastWorkingDay) === day); return gone.length ? [subscription(s, { who: gone.map((p) => p.employeeName).join(', ') })] : []; }) },
    { ...EQUIPMENT, key: 'operations.warranty.ends', label: 'A warranty ends', fields: [text('tag', 'Serial number'), date('day', 'Warranty until')], find: ({ owner, day }) => things(owner, { warrantyUntil: day }) },
    { ...EQUIPMENT, key: 'operations.service.due', label: 'Equipment needs its service', fields: [text('tag', 'Serial number')], find: ({ owner, day }) => things(owner, { serviceOn: day }) },
  ],
  templates: [
    { key: 'ops-help', group: 'Operations', name: 'Request to Operations without an answer', description: 'Reminds Operations the next day.', trigger: { key: 'operations.help.open', config: { when: 'after', days: 1, time: '10:00' } }, steps: [notify(TEAM, '{{employeeName}} still waits for help', '{{record}}')] },
    { key: 'ops-buy', group: 'Operations', name: 'Approved and not ordered', description: 'Reminds Operations three days after something was approved.', trigger: { key: 'operations.buying.open', config: { when: 'after', days: 3, time: '10:00' } }, steps: [notify(TEAM, 'Not ordered yet: {{record}}', 'Approved three days ago, for {{requesterName}}.')] },
    { key: 'ops-late', group: 'Operations', name: 'Order is late', description: 'Tells Operations the day after something should have arrived.', trigger: { key: 'operations.buying.expected', config: { when: 'after', days: 1, time: '10:00' } }, steps: [notify(TEAM, 'Should have arrived: {{record}}', 'It was expected on {{expectedOn}}. Ask the shop, or mark it as arrived.')] },
    { key: 'ops-renew', group: 'Operations', name: 'Keep or cancel a subscription', description: 'A week before the last day to decide, gives whoever looks after it and the Operations Manager a task.', trigger: { key: 'operations.subscription.decide', config: { when: 'before', days: 7, time: '09:30' } }, steps: [task(['person:responsible', 'role:operations_manager'], 'Do we keep {{record}}?', 'It renews on {{renewsOn}}. Decide by {{decideBy}}: is it used, and by how many people?', 7)] },
    { key: 'ops-access', group: 'Operations', name: 'Access of somebody who left', description: 'The day after the last working day, lists what still has to be closed.', trigger: { key: 'operations.access.left', config: { when: 'after', days: 1, time: '09:30' } }, steps: [task(TEAM, 'Close the access of {{who}} to {{record}}', 'They have left. Change shared passwords too.', 1)] },
    { key: 'ops-warranty', group: 'Operations', name: 'Warranty ends soon', description: 'Tells Operations 30 days before, so faults are still repaired for free.', trigger: { key: 'operations.warranty.ends', config: { when: 'before', days: 30, time: '10:00' } }, steps: [notify(TEAM, 'Warranty ends on {{day}}: {{record}}', 'Check it now, so faults are still repaired for free.')] },
    { key: 'ops-service', group: 'Operations', name: 'Service is due', description: 'Gives Operations a task three days before equipment needs its service.', trigger: { key: 'operations.service.due', config: { when: 'before', days: 3, time: '10:00' } }, steps: [task(TEAM, 'Service: {{record}}', 'Mark it as done on the Equipment page, and the next date follows by itself.', 3)] },
  ],
};
