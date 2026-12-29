// HR requests that need an answer from this person. They are listed with the other approvals.
const Candidate = require('../../models/Candidate');
const JobOpening = require('../../models/JobOpening');
const User = require('../../models/User');
const Policy = require('../../models/Policy');
const { hasFullAccess } = require('../roles');

async function hrWaitingFor(user, owner) {
  const final = hasFullAccess(user);
  if (!final && user.role !== 'hr') return [];
  const [openings, candidates, policies, logins] = await Promise.all([
    JobOpening.find({ owner, status: final ? 'with_operations' : 'with_hr' }).populate('requestedBy', 'name').lean(),
    final ? Candidate.find({ owner, 'offer.status': 'waiting' }).select('name offer.preparedBy updatedAt').populate('offer.preparedBy', 'name').lean() : [],
    final ? Policy.find({ owner, draftStatus: 'waiting', archived: false }).select('draft.title draftBy updatedAt').populate('draftBy', 'name').lean() : [],
    final ? User.find({ companyOwner: owner, 'accessRequest.role': { $ne: null }, _id: { $ne: user._id } }).select('name accessRequest').populate('accessRequest.by', 'name').lean() : [],
  ]);
  const item = (kind, doc, title, by, href) => ({ _id: doc._id, kind, title, by: by?.name || '', at: doc.updatedAt, href });
  return [
    ...openings.map((o) => item('opening', o, `New position: ${o.title}`, o.requestedBy, `/hr?tab=recruitment&open=${o._id}`)),
    ...candidates.map((c) => item('offer', c, `Job offer for ${c.name}`, c.offer.preparedBy, `/hr?tab=recruitment&candidate=${c._id}`)),
    ...policies.map((p) => item('policy', p, `Policy: ${p.draft?.title}`, p.draftBy, `/hr?tab=policies&open=${p._id}`)),
    ...logins.map((u) => ({ _id: u._id, kind: 'login', title: `${u.accessRequest.fresh ? 'Login' : 'New role'} for ${u.name}`, by: u.accessRequest.by?.name || '', at: u.accessRequest.at, href: '/dashboard/superadmin?show=waiting' })),
  ].sort((a, b) => a.at - b.at);
}

module.exports = { hrWaitingFor };
