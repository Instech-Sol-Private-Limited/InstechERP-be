// Clients on their way to a project. The project itself is made in utils/projects/sheet.js.
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const { emitEvent } = require('../events');
const { todayKey } = require('../calendar');
const { companyMembers, fail } = require('./access');
const { TEAMS, teamOf } = require('./teams');

const FEES = { upwork: 10, fiverr: 20 };
const cents = (n) => Math.round(Number(n) * 100) / 100;
const nameKey = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

const leadEvent = (what, lead, user) => emitEvent(`bd.lead.${what}`, {
  owner: lead.owner, actor: user?._id,
  record: { kind: 'lead', id: lead._id, label: lead.clientName, link: `/bd?tab=leads&open=${lead._id}` },
  data: { niche: lead.niche, country: lead.country, profile: lead.profile, team: TEAMS[teamOf(lead)] },
  people: { bd: lead.bd },
});

// First come, first served: two people pressing the button make one project.
async function winLead(lead, project, { value, currency, agreed = false } = {}) {
  const wasOpen = Lead.OPEN.includes(lead.status);
  const today = todayKey();
  const claimed = await Lead.updateOne({ _id: lead._id, project: null, status: lead.status }, { $set: { project: project._id, status: 'won', closedOn: lead.closedOn || today, followUpOn: null, ...(wasOpen && { lastContactOn: today }), ...(value > 0 && (agreed || wasOpen || !lead.value) && { value, currency }) } });
  if (!claimed.modifiedCount) throw fail(409, 'This client has already been handed over.');
  return () => Lead.updateOne({ _id: lead._id }, { $set: { project: null, status: lead.status, closedOn: lead.closedOn, followUpOn: lead.followUpOn, value: lead.value, currency: lead.currency } });
}

// For a won client whose project is already in the ERP.
async function linkProject(lead, id, user) {
  const project = await Project.findOne({ _id: id, user: { $in: await companyMembers(lead.owner) } });
  if (!project) throw fail(404, 'Project not found.');
  if (await Lead.exists({ project: project._id })) throw fail(409, 'Another client is already linked to this project.');
  const wasOpen = Lead.OPEN.includes(lead.status);
  await winLead(lead, project, { value: project.type === 'fixed' ? project.fixedAmount : null, currency: project.currency });
  if (!project.bd) await Project.updateOne({ _id: project._id }, { bd: lead.bd });
  if (wasOpen) leadEvent('won', lead, user);
  return project;
}

module.exports = { cents, FEES, leadEvent, linkProject, nameKey, winLead };
