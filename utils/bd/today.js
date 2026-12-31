// What somebody in BD has to do today, most urgent first.
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const { addDays, todayKey } = require('../calendar');
const { runsBd, worksInBd, mine, projectsFor } = require('./access');
const { stagesOf } = require('./stages');

async function openStages(req) {
  const projects = await Project.find({ ...(await projectsFor(req)), status: { $ne: 'cancelled' } }).distinct('_id');
  return (await stagesOf(req.companyOwnerId, projects)).filter((s) => s.state !== 'paid');
}

async function todoFor(req) {
  if (!worksInBd(req.user)) return { items: [], stages: [] };
  const today = todayKey();
  const manages = runsBd(req.user);
  const [stages, leads] = await Promise.all([
    openStages(req),
    Lead.find({ ...mine(req, 'bd'), $or: [{ status: { $in: Lead.OPEN }, followUpOn: { $ne: null, $lte: today } }, { status: 'won', project: null }] }).select('clientName bd bdName status followUpOn closedOn').populate('bd', 'name').sort('followUpOn').lean(),
  ]);
  const who = (lead) => (manages ? lead.bd?.name || lead.bdName : '');
  const items = [
    ...stages.filter((s) => s.state === 'ready').map((s) => ({ title: `Ask for the payment: ${s.title}`, detail: `${s.project.name}. The work is finished`, day: s.readyOn, href: `/bd?tab=payments&project=${s.project._id}`, late: s.readyOn <= addDays(today, -2) })),
    ...stages.filter((s) => s.state === 'requested' && s.late).map((s) => ({ title: `Not paid yet: ${s.title}`, detail: `${s.project.name}. It was expected by`, day: s.expectedOn, href: `/bd?tab=payments&project=${s.project._id}`, late: true })),
    ...leads.filter((l) => l.status === 'won').map((l) => ({ title: manages ? `Hand over ${l.clientName}` : `${l.clientName} said yes`, detail: manages ? ['Won', who(l)].filter(Boolean).join(' by ') : 'Waiting for the BD Manager to hand it over since', day: l.closedOn, href: `/bd?tab=leads&open=${l._id}`, late: false, waits: !manages })),
    ...leads.filter((l) => l.status !== 'won').map((l) => ({ title: `Follow up with ${l.clientName}`, detail: who(l) || 'Planned for', day: l.followUpOn, href: `/bd?tab=leads&open=${l._id}`, late: l.followUpOn < today })),
  ];
  return { items, stages };
}

module.exports = { todoFor };
