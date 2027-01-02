// What client support offers to automations. Everything stays inside the company: clients never get a message from here.
const { KINDS, PRIORITIES } = require('../../models/SupportTicket');

const text = (key, label) => ({ key, label, type: 'text' });
const choice = (key, label, values, names = {}) => ({ key, label, type: 'choice', options: values.map((value) => ({ value, label: names[value] || value[0].toUpperCase() + value.slice(1) })) });
const notify = (to, title, message) => ({ action: 'notify', config: { to, title, message } });

const MANAGERS = { key: 'projectManagers', label: "The project's managers" };
const BD = { key: 'bd', label: 'The BD who won the project' };
// Developers find their tickets under Development, and the link there brings them along.
const page = { group: 'Client support', about: 'none', link: '/delivery?tab=support', portalLink: '/delivery?tab=support', roleLinks: { hr: '', accountant: '' } };
const TICKET = { ...page, recordLabel: 'Ticket', people: [MANAGERS, BD, { key: 'assignee', label: 'Whoever has the ticket' }], fields: [text('project', 'Project'), choice('kind', 'Kind', KINDS, { change: 'Small change' }), choice('priority', 'Priority', PRIORITIES)] };
const MINE = '/development?tab=support';

module.exports = {
  triggers: [
    { ...TICKET, key: 'support.ticket.opened', label: 'A client ticket is added' },
    { ...TICKET, key: 'support.ticket.urgent', label: 'A client ticket is urgent' },
    { ...TICKET, key: 'support.ticket.assigned', label: 'A client ticket is given to someone', portalLink: MINE },
    { ...TICKET, key: 'support.ticket.solved', label: 'A client ticket is solved' },
    { ...TICKET, key: 'support.ticket.answer_late', label: 'A client waits too long for the first answer', portalLink: MINE },
    { ...TICKET, key: 'support.ticket.solve_late', label: 'A client ticket takes longer than planned', portalLink: MINE },
    { ...page, portalLink: '/delivery?tab=support&view=plans', key: 'support.hours.used', label: 'The support hours of this month are used up', recordLabel: 'Project', people: [MANAGERS, BD], fields: [{ key: 'hours', label: 'Hours in the plan', type: 'number' }] },
  ],
  templates: [
    { key: 'support-urgent', group: 'Client support', name: 'Urgent client ticket', description: 'Tells the project managers at once.', trigger: { key: 'support.ticket.urgent' }, steps: [notify(['person:projectManagers'], 'Urgent ticket: {{record}}', 'Project: {{project}}. Written down by {{actor}}. Answer the client first, then choose who solves it.')] },
    { key: 'support-assigned', group: 'Client support', name: 'Client ticket for you', description: 'Tells whoever has to solve it.', trigger: { key: 'support.ticket.assigned' }, steps: [notify(['person:assignee'], 'Client ticket for you: {{record}}', 'Project: {{project}}. Priority: {{priority}}.')] },
    { key: 'support-answer-late', group: 'Client support', name: 'First answer is late', description: 'Reminds whoever has the ticket and the project managers.', trigger: { key: 'support.ticket.answer_late' }, steps: [notify(['person:assignee', 'person:projectManagers'], 'The client still waits for a first answer: {{record}}', 'Project: {{project}}. Priority: {{priority}}. Tell the client that you are on it.')] },
    { key: 'support-solve-late', group: 'Client support', name: 'Client ticket is late', description: 'Reminds whoever has the ticket and the project managers.', trigger: { key: 'support.ticket.solve_late' }, steps: [notify(['person:assignee', 'person:projectManagers'], 'Ticket is late: {{record}}', 'Project: {{project}}. Priority: {{priority}}. Solve it today, or tell the client when it will be ready.')] },
    { key: 'support-hours', group: 'Client support', name: 'Support hours are used up', description: 'Tells the project managers and the BD, once a month.', trigger: { key: 'support.hours.used' }, steps: [notify(['person:projectManagers', 'person:bd'], 'Support hours used up: {{record}}', 'All {{hours}} hours of this month are used. Agree on extra work with the client before you go on.')] },
    { key: 'support-ends', group: 'Client support', name: 'Support plan ends soon', description: 'Two weeks before, asks the BD to offer a paid plan.', trigger: { key: 'pm.support.ends', config: { when: 'before', days: 14, time: '10:00' } }, steps: [notify(['person:bd'], 'Support ends in two weeks: {{record}}', 'Offer the client a paid support plan, or agree on what happens after that.')] },
  ],
};
