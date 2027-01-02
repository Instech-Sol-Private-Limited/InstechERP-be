// Tells the automations what happens with client tickets. Nothing here ever goes to a client.
const { emitEvent } = require('../events');

const LINK = '/delivery?tab=support';
const describeTicket = (ticket, project) => ({
  record: { kind: 'support_ticket', id: ticket._id, label: ticket.title, link: `${LINK}&open=${ticket._id}` },
  data: { project: project.name, kind: ticket.kind, priority: ticket.priority },
  people: { projectManagers: (project.projectManagers || []).map((m) => m._id || m), bd: project.bd?._id || project.bd, assignee: ticket.assignee?._id || ticket.assignee },
});
const ticketEvent = (what, ticket, project, user) => emitEvent(`support.ticket.${what}`, { owner: ticket.owner, actor: user?._id, ...describeTicket(ticket, project) });
const hoursUsed = (owner, project, hours) => emitEvent('support.hours.used', { owner, record: { kind: 'support_hours', id: project._id, label: project.name, link: `${LINK}&view=plans` }, data: { hours }, people: { projectManagers: project.projectManagers, bd: project.bd } });

module.exports = { hoursUsed, ticketEvent };
