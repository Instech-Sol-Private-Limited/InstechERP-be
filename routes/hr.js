// The HR department's own figures, and what needs its attention.
const express = require('express');
const Candidate = require('../models/Candidate');
const Employee = require('../models/Employee');
const HrTargets = require('../models/HrTargets');
const Journey = require('../models/Journey');
const DeskRequest = require('../models/DeskRequest');
const WelcomeSetting = require('../models/WelcomeSetting');
const Policy = require('../models/Policy');
const { protect } = require('../middleware/auth');
const { fail, hrOnly, route } = require('../utils/hr/access');
const { FIGURES, hrFigures } = require('../utils/hr/metrics');
const { hrWaitingFor } = require('../utils/hr/waiting');
const { LINK_PAGE } = require('../utils/hr/slackInvites');
const { addDays, todayKey } = require('../utils/calendar');

const router = express.Router();
router.use(protect, hrOnly);

router.get('/figures', route(async (req) => {
  const [{ values, ...rest }, saved] = await Promise.all([hrFigures(req.companyOwnerId), HrTargets.findOne({ owner: req.companyOwnerId }).lean()]);
  return {
    ...rest,
    figures: FIGURES.map(({ target = null, ...f }) => {
      const [value, count] = values[f.key];
      const goal = saved?.targets?.[f.key] ?? target;
      return { ...f, value, count, target: goal, met: value === null || goal === null ? null : f.better === 'lower' ? value <= goal : value >= goal };
    }),
  };
}));

router.put('/targets', route(async (req) => {
  const targets = {};
  for (const { key, label, unit } of FIGURES) {
    const value = req.body[key];
    if (value === undefined || value === null || value === '') continue;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || (unit === '%' && number > 100)) throw fail(400, `The target for ${label.toLowerCase()} is not possible.`);
    targets[key] = number;
  }
  await HrTargets.findOneAndUpdate({ owner: req.companyOwnerId }, { targets }, { upsert: true });
  return null;
}));

// Short and in the order things need doing. `late` items are overdue.
router.get('/attention', route(async (req) => {
  const owner = req.companyOwnerId;
  const today = todayKey();
  const soon = addDays(today, 14);
  const [waiting, journeys, probation, policies, candidates] = await Promise.all([
    hrWaitingFor(req.user, owner),
    Journey.find({ owner, status: 'active' }).populate('employee', 'employeeName').lean(),
    Employee.find({ owner, status: 'active', confirmedOn: null, probationEndsOn: { $ne: null, $lte: new Date(soon) } }).select('employeeName probationEndsOn').sort('probationEndsOn').lean(),
    Policy.find({ owner, archived: false, nextReview: { $ne: null, $lte: soon } }).select('current.title nextReview').lean(),
    Candidate.find({ owner, stage: { $in: ['applied', 'screening', 'interview', 'assessment'] }, 'interviews.status': 'planned' }).select('name interviews').lean(),
  ]);
  const items = waiting.map((w) => ({ kind: w.kind, title: w.title, detail: w.by ? `Asked by ${w.by}` : 'Waiting for your answer', href: w.href, late: false }));
  for (const j of journeys.filter((x) => x.employee)) {
    const late = j.steps.filter((s) => !s.doneAt && s.due < today).length;
    const href = `/hr?tab=${j.kind}&open=${j._id}`;
    if (j.kind === 'offboarding' && !j.leftAt && j.date <= today) items.push({ kind: j.kind, title: `${j.employee.employeeName}: last working day ${j.date === today ? 'is today' : 'has passed'}`, detail: 'Mark them as left to close their logins', href, late: j.date < today });
    if (late) items.push({ kind: j.kind, title: `${j.employee.employeeName}: ${late} ${late === 1 ? 'step is' : 'steps are'} overdue`, detail: j.kind === 'onboarding' ? 'Joining' : 'Leaving', href, late: true });
  }
  for (const e of probation) {
    const ends = e.probationEndsOn.toISOString().slice(0, 10);
    items.push({ kind: 'probation', title: `${e.employeeName}: probation ${ends < today ? 'has ended' : 'ends soon'}`, detail: 'Confirm or extend', day: ends, href: '/hr?tab=onboarding&view=probation', late: ends < today });
  }
  for (const c of candidates) {
    for (const i of c.interviews.filter((x) => x.status === 'planned' && todayKey(x.at) >= today && todayKey(x.at) <= addDays(today, 7))) items.push({ kind: 'interview', title: `Interview with ${c.name}`, detail: i.title, at: i.at, href: `/hr?tab=recruitment&candidate=${c._id}`, late: false });
  }
  const welcome = await WelcomeSetting.findOne({ owner, slackLink: { $ne: '' }, slackLinkUntil: { $nin: ['', null], $lte: addDays(today, 5) } }).lean();
  if (welcome) items.push({ kind: 'slack', title: `The Slack invite link ${welcome.slackLinkUntil < today ? 'has run out' : 'runs out soon'}`, detail: 'Add a new one for people who join', day: welcome.slackLinkUntil, href: LINK_PAGE, late: welcome.slackLinkUntil < today });
  const asks = await DeskRequest.find({ owner, desk: 'hr', $or: [{ status: 'with_staff' }, { status: 'with_employee', dueDate: { $nin: ['', null], $lt: today } }] }).populate('employee', 'employeeName').lean();
  for (const r of asks.filter((x) => x.employee)) items.push({ kind: 'request', title: `${r.employee.employeeName}: ${r.title}`, detail: r.status === 'with_staff' ? 'Waiting for HR' : 'They have not answered yet', href: '/hr?tab=asks', late: r.status === 'with_employee' });
  for (const p of policies) items.push({ kind: 'policy', title: `${p.current?.title}: time to review`, detail: 'Check that it is still right', day: p.nextReview, href: `/hr?tab=policies&open=${p._id}`, late: p.nextReview < today });
  return items.sort((a, b) => b.late - a.late);
}));

module.exports = router;
