// Client support.
const Project = require('../../../models/Project');
const SupportTicket = require('../../../models/SupportTicket');
const { followsProjects, projectFilter } = require('../../projects/access');
const { col, own, parts } = require('./kit');

module.exports = [
  {
    key: 'support-tickets', label: 'Client tickets', group: 'Projects', model: SupportTicket, days: 'createdAt', see: followsProjects,
    scope: async (req) => ({ ...own(req), project: { $in: await Project.find(await projectFilter(req)).distinct('_id') } }),
    why: 'A ticket is added in the ERP, because its clock starts at that moment.',
    columns: [
      col('project', 'Project'), col('title', 'Ticket'), col('details', 'Details'), col('contact', 'Who at the client'), col('source', 'Came in by'), col('kind', 'Kind'), col('priority', 'Priority'), col('assignee', 'Assigned to'), col('status', 'State'),
      col('createdAt', 'Added', 'time'), col('firstAnswerAt', 'First answer', 'time'), col('answeredLate', 'First answer was late'), col('solvedAt', 'Solved', 'time'), col('solvedLate', 'Solved late'), col('reopened', 'Opened again'),
      parts('notes', 'Notes', ['at', 'kind', ['by', 'User'], 'text']), col('createdBy', 'Written down by'),
    ],
  },
];
