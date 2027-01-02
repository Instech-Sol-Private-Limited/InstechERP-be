// What Business Development offers to automations. No amounts: the messages can go to anyone.
const Lead = require('../../models/Lead');
const PaymentStage = require('../../models/PaymentStage');
const ProjectPlan = require('../../models/ProjectPlan');
const { linkTo, withStates } = require('../../utils/bd/stages');
const { TEAMS, teamOf } = require('../../utils/bd/teams');

const text = (key, label) => ({ key, label, type: 'text' });
const page = (link, roleLinks) => ({ about: 'none', link, portalLink: link, roleLinks: { hr: '', accountant: '', project_manager: '', ...roleLinks } });
const BD = { key: 'bd', label: 'The BD whose client it is' };
const LEAD = { ...page('/bd?tab=leads'), group: 'Clients and leads', recordLabel: 'Client', people: [BD], fields: [text('niche', 'Niche'), text('country', 'Country'), text('profile', 'Profile'), text('team', 'Team')] };
const PAYMENT = { ...page('/delivery?tab=projects', { accountant: '/accounts?tab=clients', project_manager: '/delivery?tab=projects' }), group: 'Client payments', recordLabel: 'Payment', people: [BD], fields: [text('project', 'Project'), text('clientName', 'Client')] };

module.exports = {
  triggers: [
    { ...LEAD, key: 'bd.lead.answered', label: 'A client answers' },
    { ...LEAD, key: 'bd.lead.won', label: 'A client is won' },
    { ...LEAD, key: 'bd.lead.dead', label: 'A lead is dead' },
    {
      ...LEAD, key: 'bd.lead.follow_up', kind: 'date', label: 'A follow-up is planned',
      find: async ({ owner, day }) => (await Lead.find({ owner, status: { $in: Lead.OPEN }, followUpOn: day }).lean()).map((l) => ({ record: { kind: 'lead', id: l._id, label: l.clientName, link: `/bd?tab=leads&open=${l._id}` }, data: { niche: l.niche, country: l.country, profile: l.profile, team: TEAMS[teamOf(l)] }, people: { bd: l.bd } })),
    },
    { ...PAYMENT, key: 'bd.payment.ready', label: 'A client can be asked for a payment' },
    { ...PAYMENT, key: 'bd.payment.requested', label: 'A client is asked for a payment' },
    { ...PAYMENT, key: 'bd.payment.paid', label: 'A client paid' },
    { ...PAYMENT, key: 'bd.payment.confirmed', label: 'Accounts confirms a payment' },
    {
      ...PAYMENT, key: 'bd.payment.due', kind: 'date', label: 'The work behind a payment is due',
      find: async ({ owner, day }) => {
        const milestones = (await ProjectPlan.find({ owner, 'milestones.due': day }).select('milestones').lean()).flatMap((p) => p.milestones.filter((m) => m.due === day).map((m) => m._id));
        const stages = await withStates(owner, await PaymentStage.find({ owner, payment: null, $or: [{ milestone: { $in: milestones } }, { milestone: null, due: day }] }).lean());
        return stages.filter((s) => s.state === 'planned' && s.project.status === 'active').map((s) => ({ record: { kind: 'payment_stage', id: s._id, label: s.title, link: linkTo(s.project) }, data: { project: s.project.name, clientName: s.project.clientName }, people: { bd: s.project.bd?._id || null } }));
      },
    },
  ],
  templates: [
    {
      key: 'bd-follow-up', group: 'Clients and leads', name: 'Follow-up reminder', description: 'Reminds the BD on the morning of a planned follow-up.',
      trigger: { key: 'bd.lead.follow_up', config: { when: 'on', days: 0, time: '10:00' } },
      steps: [{ action: 'notify', config: { to: ['person:bd'], title: 'Follow up with {{record}} today', message: 'Write down what they said, and when you will be in touch again.' } }],
    },
    {
      key: 'bd-won', group: 'Clients and leads', name: 'Celebrate a new client', description: 'Tells the BD team and the project managers as soon as a client is won.',
      trigger: { key: 'bd.lead.won' },
      steps: [{ action: 'notify', config: { to: ['role:bd', 'role:bd_manager', 'role:project_manager'], title: 'New client: {{record}}', message: 'Won by {{actor}}.' } }],
    },
    {
      key: 'bd-payment-soon', group: 'Client payments', name: 'Payment coming up', description: 'Tells the BD two days before the work behind a payment is due, so the client hears about it in time.',
      trigger: { key: 'bd.payment.due', config: { when: 'before', days: 2, time: '10:00' } },
      steps: [{ action: 'notify', config: { to: ['person:bd'], title: 'Payment coming up: {{project}}', message: '{{record}} should be finished in two days. Check with the project manager, and tell {{clientName}} what comes next.' } }],
    },
    {
      key: 'bd-log', group: 'Time', name: 'Daily log reminder', description: 'Reminds the BDs every working day to complete their log.',
      trigger: { key: 'schedule', config: { every: 'weekday', time: '17:30' } },
      steps: [{ action: 'notify', config: { to: ['role:bd'], title: 'Complete your daily log', message: 'Add what you sent today on Upwork, Fiverr, LinkedIn, by phone or by email, and mark who has answered.' } }],
    },
  ],
};
