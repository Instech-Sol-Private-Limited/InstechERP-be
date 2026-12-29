const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, restrictTo } = require('../middleware/auth');
const { hasFullAccess } = require('../utils/roles');
const Project = require('../models/Project');
const Employee = require('../models/Employee');
const ProjectAssignment = require('../models/ProjectAssignment');
const TimeLog = require('../models/TimeLog');
const User = require('../models/User');

router.use(protect, restrictTo('superadmin', 'admin', 'project_manager'));

const canApproveLogs = (req) => req.user.role === 'admin' || hasFullAccess(req.user);

const companyMembers = async (req) => {
  const members = await User.find({ $or: [{ _id: req.companyOwnerId }, { companyOwner: req.companyOwnerId }, { createdBy: req.companyOwnerId }] }).select('_id').lean();
  return members.map((m) => m._id);
};

const baseProjectFilter = async (req) => ({ user: { $in: await companyMembers(req) } });

async function accessibleProjectIds(req) {
  const filter = await baseProjectFilter(req);
  if (req.user.role === 'project_manager') filter.projectManagers = req.user._id;
  const projects = await Project.find(filter).select('_id').lean();
  return projects.map((p) => p._id);
}

const stripFinance = (project) => {
  const p = project?.toObject ? project.toObject() : { ...(project || {}) };
  [
    'hourlyRate','fixedAmount','totalEarned','totalFees','netEarned','totalHours',
    'serviceFeePercent','taxPercent','totalEarnedUSD','totalEarnedPKR',
    'netEarnedUSD','netEarnedPKR','fixedAmountUSD','fixedAmountPKR',
    'hourlyRateUSD','hourlyRatePKR','expectedRevenue','outstanding',
    'paymentCount','latestPayment','payments'
  ].forEach((key) => delete p[key]);
  return p;
};

async function loadWorkspace(req, limitLogs = 120) {
  const ids = await accessibleProjectIds(req);
  const [projects, employees, assignments, logs] = await Promise.all([
    Project.find({ _id: { $in: ids } }).populate('projectManagers', 'name email role status').sort('-lastActivityAt -updatedAt').lean(),
    // Directory fields only: this feeds the PM workspace, so no salary, bank or CNIC details.
    Employee.find({ owner: req.companyOwnerId }).select('employeeName designation department supervisor workLocation status').sort('employeeName').lean(),
    ProjectAssignment.find({ owner: req.companyOwnerId, project: { $in: ids } }).populate('project', 'name platform status priority deadline clientName deliveryStage healthStatus completionPercent operationalHours taskUpdateCount').populate('employee', 'employeeName designation department status').sort('-createdAt').lean(),
    TimeLog.find({ owner: req.companyOwnerId, project: { $in: ids } }).populate('project', 'name platform status deliveryStage healthStatus completionPercent').populate('employee', 'employeeName designation department').populate('loggedBy', 'name role').sort('-date -createdAt').limit(limitLogs).lean(),
  ]);
  return { ids, projects, employees, assignments, logs };
}

router.get('/dashboard', async (req, res, next) => {
  try {
    const { projects, employees, assignments, logs } = await loadWorkspace(req);
    const totalHours = logs.reduce((s, l) => s + (l.hours || 0), 0);
    const activeAssignments = assignments.filter((a) => a.status === 'active').length;
    const busyResources = new Set(assignments.filter((a) => a.status === 'active' && a.employee?._id).map((a) => String(a.employee._id))).size;
    const overdueProjects = projects.filter((p) => p.status === 'active' && p.deadline && new Date(p.deadline) < new Date()).length;
    const blockedProjects = projects.filter((p) => ['blocked', 'needs_attention', 'at_risk'].includes(p.healthStatus)).length;
    res.json({
      success: true,
      data: {
        stats: {
          activeProjects: projects.filter((p) => p.status === 'active').length,
          totalProjects: projects.length,
          employees: employees.length,
          activeAssignments,
          busyResources,
          totalHours,
          submittedLogs: logs.filter((l) => ['submitted','pending'].includes(l.status)).length,
          approvedLogs: logs.filter((l) => l.status === 'approved').length,
          overdueProjects,
          blockedProjects,
        },
        projects: projects.map(stripFinance),
        employees,
        assignments,
        logs,
      },
    });
  } catch (err) { next(err); }
});

router.get('/projects', async (req, res, next) => {
  try {
    const ids = await accessibleProjectIds(req);
    const projects = await Project.find({ _id: { $in: ids } }).populate('projectManagers', 'name email role status').sort('-lastActivityAt -updatedAt').lean();
    res.json({ success: true, data: projects.map(stripFinance) });
  } catch (err) { next(err); }
});

router.get('/projects/:id', async (req, res, next) => {
  try {
    const ids = (await accessibleProjectIds(req)).map(String);
    if (!ids.includes(String(req.params.id))) return res.status(404).json({ success: false, message: 'Project not found or not assigned to you.' });
    const [project, assignments, logs] = await Promise.all([
      Project.findById(req.params.id).populate('projectManagers', 'name email role status').lean(),
      ProjectAssignment.find({ owner: req.companyOwnerId, project: req.params.id }).populate('employee', 'employeeName designation department status email').sort('-createdAt').lean(),
      TimeLog.find({ owner: req.companyOwnerId, project: req.params.id }).populate('employee', 'employeeName designation department').populate('loggedBy', 'name role').sort('-date -createdAt').lean(),
    ]);
    res.json({ success: true, data: { ...stripFinance(project), assignments, timeLogs: logs } });
  } catch (err) { next(err); }
});

router.get('/assignments', async (req, res, next) => {
  try {
    const ids = await accessibleProjectIds(req);
    const assignments = await ProjectAssignment.find({ owner: req.companyOwnerId, project: { $in: ids } }).populate('project', 'name platform status priority deadline clientName deliveryStage healthStatus completionPercent').populate('employee', 'employeeName designation department status').sort('-createdAt').lean();
    res.json({ success: true, data: assignments });
  } catch (err) { next(err); }
});

router.post('/assignments', [
  body('project').notEmpty().withMessage('Project is required'),
  body('employee').notEmpty().withMessage('Employee is required'),
  body('allocationPercent').optional().isFloat({ min: 0, max: 100 }),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const ids = (await accessibleProjectIds(req)).map(String);
    if (!ids.includes(String(req.body.project))) return res.status(404).json({ success: false, message: 'Project not found or not assigned to you.' });
    const employee = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    const assignment = await ProjectAssignment.create({ ...req.body, owner: req.companyOwnerId, createdBy: req.user._id });
    await assignment.populate('project', 'name platform status priority deadline clientName deliveryStage healthStatus completionPercent');
    await assignment.populate('employee', 'employeeName designation department status');
    res.status(201).json({ success: true, data: assignment });
  } catch (err) { next(err); }
});

router.patch('/assignments/:id', async (req, res, next) => {
  try {
    const allowed = ['project', 'employee', 'roleTitle', 'allocationPercent', 'status', 'startDate', 'endDate', 'notes'];
    const updates = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });
    const ids = (await accessibleProjectIds(req)).map(String);
    const existing = await ProjectAssignment.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!existing || !ids.includes(String(existing.project))) return res.status(404).json({ success: false, message: 'Assignment not found.' });
    if (updates.project && !ids.includes(String(updates.project))) return res.status(404).json({ success: false, message: 'Project not found or not assigned to you.' });
    const assignment = await ProjectAssignment.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true }).populate('project', 'name platform status priority deadline clientName deliveryStage healthStatus completionPercent').populate('employee', 'employeeName designation department status');
    res.json({ success: true, data: assignment });
  } catch (err) { next(err); }
});

router.delete('/assignments/:id', async (req, res, next) => {
  try {
    const ids = (await accessibleProjectIds(req)).map(String);
    const existing = await ProjectAssignment.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!existing || !ids.includes(String(existing.project))) return res.status(404).json({ success: false, message: 'Assignment not found.' });
    await ProjectAssignment.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Assignment deleted.' });
  } catch (err) { next(err); }
});

router.get('/time-logs', async (req, res, next) => {
  try {
    const ids = await accessibleProjectIds(req);
    const { project, employee, status, month, weekStart, year } = req.query;
    const filter = { owner: req.companyOwnerId, project: { $in: ids } };
    if (project) filter.project = project;
    if (employee) filter.employee = employee;
    if (status) filter.status = status;
    if (month) { const start = new Date(`${month}-01T00:00:00.000Z`); const end = new Date(start); end.setMonth(end.getMonth() + 1); filter.date = { $gte: start, $lt: end }; }
    else if (weekStart) { const start = new Date(`${weekStart}T00:00:00.000Z`); const end = new Date(start); end.setDate(end.getDate() + 7); filter.date = { $gte: start, $lt: end }; }
    else if (year) { filter.date = { $gte: new Date(`${year}-01-01T00:00:00.000Z`), $lt: new Date(`${Number(year)+1}-01-01T00:00:00.000Z`) }; }
    const logs = await TimeLog.find(filter).populate('project', 'name platform status deliveryStage healthStatus completionPercent').populate('employee', 'employeeName designation department').populate('loggedBy', 'name role').sort('-date -createdAt').lean();
    res.json({ success: true, data: logs });
  } catch (err) { next(err); }
});

router.post('/time-logs', [
  body('project').notEmpty().withMessage('Project is required'),
  body('hours').isFloat({ min: 0, max: 24 }).withMessage('Hours should be between 0 and 24'),
  body('taskTitle').trim().notEmpty().withMessage('Task title is required'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const ids = (await accessibleProjectIds(req)).map(String);
    if (!ids.includes(String(req.body.project))) return res.status(404).json({ success: false, message: 'Project not found or not assigned to you.' });
    if (req.body.employee) {
      const employee = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId });
      if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    }
    if (['approved', 'rejected'].includes(req.body.status) && !canApproveLogs(req)) {
      return res.status(403).json({ success: false, message: 'Only the Super Admin, an admin or the Operations Manager can approve or reject time logs.' });
    }
    const log = await TimeLog.create({ ...req.body, owner: req.companyOwnerId, loggedBy: req.user._id });
    await log.populate('project', 'name platform status deliveryStage healthStatus completionPercent');
    await log.populate('employee', 'employeeName designation department');
    await log.populate('loggedBy', 'name role');
    res.status(201).json({ success: true, data: log });
  } catch (err) { next(err); }
});

router.patch('/time-logs/:id', async (req, res, next) => {
  try {
    const allowed = ['project', 'employee', 'date', 'hours', 'taskTitle', 'taskDetails', 'blockers', 'deliverableLink', 'sprint', 'status'];
    const updates = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });
    const ids = (await accessibleProjectIds(req)).map(String);
    const existing = await TimeLog.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!existing || !ids.includes(String(existing.project))) return res.status(404).json({ success: false, message: 'Time log not found.' });
    if (updates.project && !ids.includes(String(updates.project))) return res.status(404).json({ success: false, message: 'Project not found or not assigned to you.' });
    if (!canApproveLogs(req)) {
      if (existing.status === 'approved') return res.status(409).json({ success: false, message: 'This time log is approved. Ask an admin to reopen it before changing it.' });
      if (['approved', 'rejected'].includes(updates.status) && updates.status !== existing.status) {
        return res.status(403).json({ success: false, message: 'Only the Super Admin, an admin or the Operations Manager can approve or reject time logs.' });
      }
    }
    const log = await TimeLog.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true }).populate('project', 'name platform status deliveryStage healthStatus completionPercent').populate('employee', 'employeeName designation department').populate('loggedBy', 'name role');
    res.json({ success: true, data: log });
  } catch (err) { next(err); }
});

router.delete('/time-logs/:id', async (req, res, next) => {
  try {
    const ids = (await accessibleProjectIds(req)).map(String);
    const existing = await TimeLog.findOne({ _id: req.params.id, owner: req.companyOwnerId });
    if (!existing || !ids.includes(String(existing.project))) return res.status(404).json({ success: false, message: 'Time log not found.' });
    if (existing.status === 'approved' && !canApproveLogs(req)) return res.status(409).json({ success: false, message: 'This time log is approved. Ask an admin to reopen it before deleting it.' });
    await TimeLog.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Time log deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
