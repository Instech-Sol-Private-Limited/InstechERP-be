// A manager's own team: attendance, KPIs and monthly performance. Nothing here carries salaries.
const express = require('express');
const Employee = require('../models/Employee');
const Kpi = require('../models/Kpi');
const PerformanceReview = require('../models/PerformanceReview');
const TimeLog = require('../models/TimeLog');
const User = require('../models/User');
const { protect, restrictTo } = require('../middleware/auth');
const { addDays, addMonths, isMonthKey, todayKey } = require('../utils/calendar');
const { withScore } = require('../utils/performance');
const { MANAGER_ROLES, hasFullAccess } = require('../utils/roles');
const { measurePeople } = require('../utils/projects/metrics');
const { measureDevelopers } = require('../utils/development/metrics');
const { measureBd } = require('../utils/bd/metrics');
const { SOURCES } = require('../utils/projects/kpiSources');
const { monthlyTimesheet } = require('../utils/timesheet');

const router = express.Router();
router.use(protect, restrictTo('superadmin', ...MANAGER_ROLES));

const fail = (status, message) => Object.assign(new Error(message), { status });
const MEMBER_FIELDS = 'employeeName designation department status manager owner shift dateOfJoining';

// HR looks at every team but only reviews its own. The Super Admin and the Operations Manager do both.
const seesAllTeams = (user) => hasFullAccess(user) || user.role === 'hr';
const canReview = (user, managerId) => hasFullAccess(user) || String(managerId) === String(user._id);

// Nobody reads or writes their own review here; the portal shows what was shared with them.
const isSelf = (user, employeeId) => user.role !== 'superadmin' && !!user.employee && String(user.employee) === String(employeeId);

const readMonth = (value) => {
  const month = value || todayKey().slice(0, 7);
  if (!isMonthKey(month)) throw fail(400, 'Month must be YYYY-MM.');
  return month;
};

async function findMember(req) {
  const employee = await Employee.findOne({ _id: req.params.employee, owner: req.companyOwnerId }).select(MEMBER_FIELDS).lean();
  if (!employee || isSelf(req.user, employee._id) || !(seesAllTeams(req.user) || String(employee.manager) === String(req.user._id))) throw fail(404, 'This person is not in your team.');
  return employee;
}

// ?manager= picks a team; "none" lists the people who are not in one yet.
router.get('/', async (req, res, next) => {
  try {
    const month = readMonth(req.query.month);
    const owner = req.companyOwnerId;
    const everyone = seesAllTeams(req.user);
    const [teams, counts] = everyone
      ? await Promise.all([
          User.find({ companyOwner: owner, role: { $in: MANAGER_ROLES } }).select('name role status').sort('name').lean(),
          Employee.aggregate([{ $match: { owner, status: 'active' } }, { $group: { _id: '$manager', count: { $sum: 1 } } }]),
        ])
      : [[], []];
    const countOf = (id) => counts.find((c) => String(c._id) === String(id))?.count || 0;
    // Without a choice: your own team, or the first one with people in it.
    let wanted = (everyone && req.query.manager) || String(req.user._id);
    if (everyone && !req.query.manager && !countOf(wanted)) wanted = String((teams.find((t) => countOf(t._id)) || teams[0])?._id || wanted);
    if (everyone && wanted !== 'none' && wanted !== String(req.user._id) && !teams.some((t) => String(t._id) === wanted)) throw fail(404, 'Team not found.');

    const manager = wanted === 'none' ? null : wanted;
    const [found, kpis] = await Promise.all([
      Employee.find({ owner, manager, status: 'active' }).select(MEMBER_FIELDS).sort('employeeName').lean(),
      manager ? Kpi.find({ owner, manager }).sort('createdAt').lean() : [],
    ]);
    const members = found.filter((m) => !isSelf(req.user, m._id));
    const ids = members.map((m) => m._id);
    const start = new Date(`${month}-01T00:00:00.000Z`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const sources = kpis.filter((k) => k.source);
    const [first, last] = [`${month}-01`, addDays(addMonths(`${month}-01`, 1), -1)];
    const [reviews, hours, sheets, measured, developers, bds] = await Promise.all([
      PerformanceReview.find({ employee: { $in: ids }, month }).populate('reviewedBy', 'name').lean(),
      TimeLog.aggregate([{ $match: { owner, employee: { $in: ids }, date: { $gte: start, $lt: end }, status: { $nin: ['draft', 'rejected'] } } }, { $group: { _id: '$employee', hours: { $sum: '$hours' } } }]),
      Promise.all(members.map((m) => monthlyTimesheet(m, month))),
      sources.length ? measurePeople(owner, ids, first, last) : {},
      sources.length ? measureDevelopers(owner, ids, first, last) : {},
      sources.length ? measureBd(owner, ids, first, last) : {},
    ]);
    res.json({
      success: true,
      data: {
        month,
        manager: wanted,
        canReview: !!manager && canReview(req.user, manager),
        teams: teams.filter((t) => t.status === 'active' || countOf(t._id)).map((t) => ({ _id: t._id, name: t.name, role: t.role, members: countOf(t._id) })),
        withoutTeam: countOf(null),
        kpis,
        sources: SOURCES,
        members: members.map((m, i) => {
          const review = reviews.find((r) => String(r.employee) === String(m._id));
          return {
            _id: m._id,
            employeeName: m.employeeName,
            designation: m.designation,
            department: m.department,
            attendance: sheets[i].summary,
            loggedHours: hours.find((h) => String(h._id) === String(m._id))?.hours || 0,
            // What the ERP already knows, by KPI.
            measured: Object.fromEntries(sources.map((k) => [k._id, ({ ...measured[m._id], ...developers[m._id], ...bds[m._id] })[k.source] ?? null])),
            review: review ? withScore(review) : null,
          };
        }),
      },
    });
  } catch (err) { next(err); }
});

router.get('/members/:employee', async (req, res, next) => {
  try {
    const month = readMonth(req.query.month);
    const employee = await findMember(req);
    const [sheet, history] = await Promise.all([
      monthlyTimesheet(employee, month),
      PerformanceReview.find({ employee: employee._id }).populate('reviewedBy', 'name').sort('-month').limit(12).lean(),
    ]);
    res.json({ success: true, data: { days: sheet.days, history: history.map(withScore) } });
  } catch (err) { next(err); }
});

// Saves one person's month: a result for any of the team's KPIs, a rating and a comment.
router.put('/members/:employee/review', async (req, res, next) => {
  try {
    const month = readMonth(req.body.month);
    if (month > todayKey().slice(0, 7)) throw fail(400, 'This month has not started yet.');
    const employee = await findMember(req);
    if (!employee.manager) throw fail(409, 'Put this person in a team first.');
    if (!canReview(req.user, employee.manager)) throw fail(403, 'Only their manager can review this person.');

    const given = Array.isArray(req.body.results) ? req.body.results.filter((r) => r?.kpi && r.value !== '' && r.value !== null && r.value !== undefined) : [];
    const review = (await PerformanceReview.findOne({ employee: employee._id, month })) || new PerformanceReview({ owner: req.companyOwnerId, employee: employee._id, month });
    const kpis = await Kpi.find({ owner: req.companyOwnerId, manager: employee.manager }).lean();
    const results = [];
    for (const { kpi: id, value } of given) {
      // A KPI already in this review keeps the target it was measured against.
      const kpi = review.results.find((r) => String(r.kpi) === String(id)) || kpis.find((k) => String(k._id) === String(id));
      if (!kpi || results.some((r) => String(r.kpi) === String(id))) throw fail(400, 'One of these KPIs no longer exists. Refresh and try again.');
      if (!Number.isFinite(Number(value))) throw fail(400, `The result for ${kpi.name} must be a number.`);
      results.push({ kpi: id, name: kpi.name, unit: kpi.unit, target: kpi.target, better: kpi.better, value: Number(value) });
    }
    review.set({ results, rating: req.body.rating || null, comment: req.body.comment || '', shared: req.body.shared === true, reviewedBy: req.user._id });
    await review.save();
    res.json({ success: true, data: withScore(review.toObject()) });
  } catch (err) { next(err); }
});

const KPI_FIELDS = ['name', 'unit', 'target', 'better', 'source'];
const pickKpi = (body) => Object.fromEntries(KPI_FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));

router.post('/kpis', async (req, res, next) => {
  try {
    const manager = req.body.manager || String(req.user._id);
    if (!canReview(req.user, manager)) throw fail(403, 'You can only set KPIs for your own team.');
    if (!(await User.exists({ _id: manager, companyOwner: req.companyOwnerId, role: { $in: MANAGER_ROLES } }))) throw fail(404, 'Team not found.');
    const kpi = await Kpi.create({ ...pickKpi(req.body), owner: req.companyOwnerId, manager });
    res.status(201).json({ success: true, data: kpi });
  } catch (err) { next(err); }
});

const findKpi = async (req) => {
  const kpi = await Kpi.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!kpi || !canReview(req.user, kpi.manager)) throw fail(404, 'KPI not found.');
  return kpi;
};

router.patch('/kpis/:id', async (req, res, next) => {
  try {
    const kpi = await findKpi(req);
    kpi.set(pickKpi(req.body));
    await kpi.save();
    res.json({ success: true, data: kpi });
  } catch (err) { next(err); }
});

// Months already reviewed keep their results.
router.delete('/kpis/:id', async (req, res, next) => {
  try {
    await (await findKpi(req)).deleteOne();
    res.json({ success: true, message: 'KPI deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
