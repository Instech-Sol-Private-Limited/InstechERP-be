// Brings the old BD sheets into the ERP from a prepared file. It can be run again: what is already here is left alone.
const BdMoney = require('../../models/BdMoney');
const Lead = require('../../models/Lead');
const Payment = require('../../models/Payment');
const PaymentStage = require('../../models/PaymentStage');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const Proposal = require('../../models/Proposal');
const { assertOpen } = require('../accounts/periods');
const { getCurrencySetting } = require('../currency');
const { recalcProjectFinancials } = require('../projectOps');
const { companyMembers, fail, pick, settingsFor } = require('./access');
const { FEES, nameKey } = require('./leads');

const list = (value) => (Array.isArray(value) ? value : []);
const jobKey = (link) => String(link || '').split('?')[0];
const proposalKey = (p) => jobKey(p.link) || `${p.sentOn}|${nameKey(p.title)}`;
const leadKey = (l) => `${nameKey(l.clientName)}|${l.repliedOn}|${nameKey(l.project)}`;
const moneyKey = (m) => `${m.kind}|${m.day}|${m.profile}|${m.amount}`;
const LEAD = ['clientName', 'country', 'profile', 'source', 'niche', 'title', 'link', 'clientBudget', 'offer', 'proposalSentOn', 'repliedOn', 'met', 'lastContactOn', 'followUpOn', 'status', 'lostWhy', 'closedOn', 'value', 'currency'];

// What the file has, what is here already, and where each project would go.
async function look(owner, file) {
  if (file?.format !== 'instech-bd') throw fail(400, 'This is not a BD import file.');
  const [proposals, leads, money] = [list(file.proposals), list(file.leads), list(file.money)];
  if (proposals.length > 3000 || leads.length > 1000 || money.length > 1000) throw fail(400, 'This file is too large.');
  const members = await companyMembers(owner);
  const [oldProposals, oldLeads, oldMoney, projects] = await Promise.all([
    Proposal.find({ owner }).select('link sentOn title').lean(),
    Lead.find({ owner }).select('clientName repliedOn project').populate('project', 'name').lean(),
    BdMoney.find({ owner }).select('kind day profile amount').lean(),
    Project.find({ user: { $in: members } }).select('name type fixedAmount bd').lean(),
  ]);
  const [stages, payments, linked] = await Promise.all([PaymentStage.find({ owner }).distinct('project'), Payment.find({ project: { $in: projects.map((p) => p._id) } }).distinct('project'), Lead.find({ owner, project: { $ne: null } }).distinct('project')]);
  const has = (ids, p) => ids.some((id) => String(id) === String(p._id));
  const seen = { p: new Set(oldProposals.map(proposalKey)), l: new Set(oldLeads.map((l) => `${nameKey(l.clientName)}|${l.repliedOn}|${nameKey(l.project?.name)}`)), m: new Set() };
  const moneyLeft = oldMoney.map(moneyKey);
  const jobs = [];
  for (const l of leads) {
    if (!l.project) continue;
    const names = [l.project, ...list(l.alsoCalled)].map(nameKey);
    const match = projects.find((p) => names.includes(nameKey(p.name)));
    jobs.push({ lead: l, match, stages: match && has(stages, match), payments: match && has(payments, match), linked: match && has(linked, match) });
  }
  return {
    proposals: proposals.filter((p) => { const k = proposalKey(p); const is = seen.p.has(k); seen.p.add(k); return !is; }),
    leads: leads.filter((l) => {
      const job = jobs.find((j) => j.lead === l);
      return !(job?.linked || seen.l.has(leadKey(l)));
    }),
    // The same amount can be bought twice on a day, so equal lines are counted, not merged.
    money: money.filter((m) => { const at = moneyLeft.indexOf(moneyKey(m)); if (at < 0) return true; moneyLeft.splice(at, 1); return false; }),
    jobs, members, total: { proposals: proposals.length, leads: leads.length, money: money.length },
  };
}

// The part the page shows before anything is saved.
async function check(owner, file) {
  const found = await look(owner, file);
  return {
    total: found.total,
    fresh: { proposals: found.proposals.length, leads: found.leads.length, money: found.money.length },
    names: [...new Set([...list(file.proposals).map((p) => p.by), ...list(file.leads).map((l) => l.bd)].filter(Boolean))].sort(),
    projects: found.jobs.map(({ lead, match, stages, payments }) => ({
      name: lead.project, clientName: lead.clientName, value: lead.value, currency: lead.currency || 'USD', found: match?.name || null,
      stages: list(lead.payments).length, stagesHere: !!stages, received: list(lead.payments).filter((p) => p.paidOn).reduce((s, p) => s + p.amount, 0), paymentsHere: !!payments,
    })),
  };
}

// `people` is { "name in the sheet": login id }. A name without a login stays as a name.
async function save(owner, file, people, user) {
  const { proposals, leads, money, jobs, members } = await look(owner, file);
  const login = (name) => (members.some((m) => String(m) === String(people?.[name])) ? people[name] : null);
  const person = (name, idKey, nameKeyName) => ({ [idKey]: login(name), [nameKeyName]: login(name) ? '' : name || '' });

  // Everything is checked before the first line is saved.
  const newMoney = money.map((m) => new BdMoney({ ...pick(m, ['kind', 'day', 'profile', 'amount', 'fee', 'expectedOn', 'arrivedOn', 'note']), owner, by: user._id }));
  const newProposals = proposals.map((p) => new Proposal({ ...pick(p, ['sentOn', 'profile', 'title', 'link', 'country', 'clientHistory', 'strategy', 'place', 'extras', 'connects', 'boost', 'refunded', 'activity', 'viewedOn', 'closedOn', 'closedWhy']), owner, ...person(p.by, 'by', 'byName') }));
  const newLeads = leads.map((l) => ({ entry: l, doc: new Lead({ ...pick(l, LEAD), owner, ...person(l.bd, 'bd', 'bdName'), notes: l.note ? [{ day: l.lastContactOn || l.repliedOn, byName: 'From the BD sheet', text: l.note }] : [] }) }));
  await Promise.all([...newMoney, ...newProposals, ...newLeads.map((l) => l.doc)].map((d) => d.validate()));
  await assertOpen(owner, ...jobs.filter((j) => !j.payments).flatMap((j) => list(j.lead.payments).map((p) => p.paidOn).filter(Boolean)));

  if (newMoney.length) await BdMoney.insertMany(newMoney);
  if (newProposals.length) await Proposal.insertMany(newProposals);
  const { usdToPkrRate } = await getCurrencySetting(owner);
  const done = { proposals: newProposals.length, leads: newLeads.length, money: newMoney.length, projectsAdded: [], projectsFilled: [], payments: 0 };
  for (const job of jobs) {
    const { lead: entry, match } = job;
    const at = newLeads.find((l) => l.entry === entry);
    const hourly = entry.type === 'hourly';
    let project = match && (await Project.findById(match._id));
    if (!project) {
      project = await Project.create({
        user: user._id, name: entry.project, clientName: entry.clientName, platform: 'upwork', type: entry.type || 'fixed', currency: 'USD', fixedAmount: hourly ? null : entry.value, serviceFeePercent: FEES.upwork,
        startDate: entry.closedOn, deadline: entry.deadline || null, bd: login(entry.bd), ...(entry.finished && { status: 'completed', deliveryStage: 'delivered', completionPercent: 100 }),
      });
      done.projectsAdded.push(project.name);
    } else {
      // Only what is empty is filled in.
      if (project.type === 'fixed' && !project.fixedAmount && entry.value) project.fixedAmount = entry.value;
      if (!project.bd) project.bd = login(entry.bd);
      if (project.isModified()) { await project.save(); done.projectsFilled.push(project.name); }
    }
    if (!job.stages) {
      const fee = (amount) => Math.round(amount * (project.serviceFeePercent || FEES.upwork)) / 100;
      const steps = (await ProjectPlan.findOne({ project: project._id }).select('milestones').lean())?.milestones || [];
      for (const p of list(entry.payments)) {
        const step = p.milestone && steps.find((m) => nameKey(m.title) === nameKey(p.milestone));
        const stage = new PaymentStage({ owner, project: project._id, title: p.title, about: p.about || '', amount: p.amount, currency: 'USD', due: p.due || null, milestone: step?._id || null, ...(p.paidOn && { requestedOn: p.paidOn }) });
        if (p.paidOn && !job.payments) {
          const payment = await Payment.create({ user: project.user, project: project._id, date: new Date(p.paidOn), currency: 'USD', exchangeRateSnapshot: usdToPkrRate, amount: p.amount, feeAmount: fee(p.amount), netAmount: p.amount - fee(p.amount), status: 'received', paymentMethod: 'Upwork', note: p.title });
          stage.payment = payment._id;
          done.payments += 1;
        } else if (p.paidOn) continue; // already typed in on the project page
        await stage.save();
      }
    }
    if (at) at.doc.project = project._id;
    await recalcProjectFinancials(project._id, owner);
  }
  if (newLeads.length) await Lead.insertMany(newLeads.map((l) => l.doc));

  // The proposal a client came from: the same person's proposal with this job title or link.
  const settings = await settingsFor(owner);
  settings.profiles = [...new Set([...settings.profiles, ...list(file.profiles)])];
  settings.niches = [...new Set([...settings.niches, ...list(file.niches)])];
  await settings.save();
  for (const p of newProposals) {
    const source = proposals[newProposals.indexOf(p)];
    if (!source.client) continue;
    const lead = await Lead.findOne({ owner, clientName: source.client, proposal: null, proposalSentOn: source.sentOn });
    if (!lead) continue;
    await Proposal.updateOne({ _id: p._id }, { lead: lead._id });
    await Lead.updateOne({ _id: lead._id }, { proposal: p._id });
  }
  return done;
}

module.exports = { check, save };
