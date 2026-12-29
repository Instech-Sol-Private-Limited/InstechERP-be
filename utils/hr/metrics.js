// The figures the HR department is measured on, worked out from what is already in the ERP.
const Candidate = require('../../models/Candidate');
const Employee = require('../../models/Employee');
const JobOpening = require('../../models/JobOpening');
const Journey = require('../../models/Journey');
const Kpi = require('../../models/Kpi');
const PerformanceReview = require('../../models/PerformanceReview');
const Policy = require('../../models/Policy');
const PolicyAcknowledgement = require('../../models/PolicyAcknowledgement');
const User = require('../../models/User');
const { addDays, addMonths, todayKey } = require('../calendar');
const { MANAGER_ROLES } = require('../roles');
const { audienceOf, confirmBy } = require('./policies');

// `better` says which side of the target is good. Only two have a target before HR sets one,
// because for those "everyone" is the point.
const FIGURES = [
  { key: 'timeToFill', label: 'Time to fill a position', unit: 'days', better: 'lower', about: 'From opening the position to hiring someone' },
  { key: 'timeToHire', label: 'Time to hire a candidate', unit: 'days', better: 'lower', about: 'From applying to being hired' },
  { key: 'offerAcceptance', label: 'Offers accepted', unit: '%', better: 'higher', about: 'Of the offers that were answered' },
  { key: 'turnover', label: 'Staff turnover', unit: '%', better: 'lower', about: 'People who left, compared with the average number of employees' },
  { key: 'newHireRetention', label: 'New hires who stayed 90 days', unit: '%', better: 'higher', about: 'Of the people who joined at least 90 days ago' },
  { key: 'stepsOnTime', label: 'Joining and leaving steps on time', unit: '%', better: 'higher', about: 'Of the steps that were due' },
  { key: 'policiesConfirmed', label: 'Policies confirmed', unit: '%', better: 'higher', target: 100, about: 'Current policies confirmed, of those already due' },
  { key: 'reviewsDone', label: 'Monthly reviews done', unit: '%', better: 'higher', target: 100, about: 'Last month, everyone who has a manager' },
];

const DAY = 86400000;
const keyOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null);
const mean = (list) => (list.length ? Math.round(list.reduce((s, n) => s + n, 0) / list.length) : null);
const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);

async function hrFigures(owner) {
  const today = todayKey();
  const from = addMonths(today, -12);
  const lastMonth = addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const since = new Date(from);

  const [employees, candidates, openings, journeys, policies, confirmations, reviews, managers, kpis] = await Promise.all([
    Employee.find({ owner }).select('status dateOfJoining lastWorkingDay department manager createdAt').lean(),
    Candidate.find({ owner, $or: [{ hiredAt: { $gte: since } }, { 'offer.answeredAt': { $gte: since } }] }).select('opening appliedOn hiredAt offer.status offer.answeredAt').lean(),
    JobOpening.find({ owner }).select('openedAt').lean(),
    Journey.find({ owner, status: { $ne: 'cancelled' }, date: { $gte: from } }).select('steps.due steps.doneAt').lean(),
    Policy.find({ owner, archived: false, current: { $ne: null } }).select('current').lean(),
    PolicyAcknowledgement.find({ owner }).select('policy version employee').lean(),
    PerformanceReview.find({ owner, month: lastMonth }).select('employee').lean(),
    User.find({ companyOwner: owner, role: { $in: MANAGER_ROLES }, status: 'active' }).select('name role employee').sort('name').lean(),
    Kpi.aggregate([{ $match: { owner } }, { $group: { _id: '$manager', count: { $sum: 1 } } }]),
  ]);

  const hired = candidates.filter((c) => c.hiredAt && c.hiredAt >= since);
  const openedAt = Object.fromEntries(openings.map((o) => [String(o._id), o.openedAt]));
  const answered = candidates.filter((c) => c.offer?.answeredAt >= since && ['accepted', 'declined'].includes(c.offer.status));

  // Someone without a joining date counts from the day their record was made.
  const people = employees.map((e) => ({ ...e, joined: keyOf(e.dateOfJoining || e.createdAt), left: keyOf(e.lastWorkingDay) }));
  const active = people.filter((e) => e.status === 'active');
  // Left without a last working day: nobody knows when, so they are not counted.
  const undated = people.filter((e) => e.status !== 'active' && !e.left).length;
  const known = people.filter((e) => e.status === 'active' || e.left);
  const leavers = known.filter((e) => e.status !== 'active' && e.left >= from && e.left <= today);
  const countOn = (day) => known.filter((e) => e.joined <= day && (e.status === 'active' || e.left >= day)).length;
  const average = (countOn(from) + countOn(today)) / 2;
  const newHires = known.filter((e) => e.joined >= from && e.joined <= addDays(today, -90));
  const stayed = newHires.filter((e) => e.status === 'active' || e.left >= addDays(e.joined, 90));

  const due = journeys.flatMap((j) => j.steps).filter((s) => s.due < today || s.doneAt);
  const onTime = due.filter((s) => s.doneAt && todayKey(s.doneAt) <= s.due);

  const done = new Set(confirmations.map((c) => `${c.policy} ${c.version} ${c.employee}`));
  const wanted = policies.filter((p) => p.current.mustConfirm).flatMap((p) => audienceOf(p.current, active).map((e) => ({ done: done.has(`${p._id} ${p.current.version} ${e._id}`), by: confirmBy(p.current, e) })));
  const counted = wanted.filter((w) => w.done || w.by < today);

  const reviewed = new Set(reviews.map((r) => String(r.employee)));
  const inTeams = active.filter((e) => e.manager && e.joined.slice(0, 7) <= lastMonth);

  const values = {
    timeToFill: [mean(hired.filter((c) => openedAt[c.opening]).map((c) => Math.max(0, Math.round((c.hiredAt - openedAt[c.opening]) / DAY)))), hired.length],
    timeToHire: [mean(hired.map((c) => Math.max(0, Math.round((new Date(todayKey(c.hiredAt)) - new Date(c.appliedOn)) / DAY)))), hired.length],
    offerAcceptance: [share(answered.filter((c) => c.offer.status === 'accepted').length, answered.length), answered.length],
    turnover: [average ? Math.round((leavers.length / average) * 100) : null, leavers.length],
    newHireRetention: [share(stayed.length, newHires.length), newHires.length],
    stepsOnTime: [share(onTime.length, due.length), due.length],
    policiesConfirmed: [share(counted.filter((w) => w.done).length, counted.length), counted.length],
    reviewsDone: [share(inTeams.filter((e) => reviewed.has(String(e._id))).length, inTeams.length), inTeams.length],
  };

  const teams = managers.map((m) => {
    const members = inTeams.filter((e) => String(e.manager) === String(m._id));
    return { _id: m._id, name: m.name, role: m.role, people: active.filter((e) => String(e.manager) === String(m._id)).length, kpis: kpis.find((k) => String(k._id) === String(m._id))?.count || 0, reviewed: members.filter((e) => reviewed.has(String(e._id))).length, toReview: members.length };
  }).filter((t) => t.people || t.kpis);

  return { values, teams, lastMonth, from, undated, withoutManager: active.filter((e) => !e.manager).length };
}

module.exports = { FIGURES, hrFigures };
