// Tells the automations (automation/) what happened to a record. Called after it is saved.
const { emitEvent } = require('./events');

const employeeEvent = (type, employee, { owner, actor, data = {} }) =>
  emitEvent(type, { owner, actor, employee: employee._id, record: { kind: 'employee', id: employee._id, label: employee.employeeName }, data });

// `what` is requested, approved or rejected. `employee` is the record of the person who asked, if they have one.
function requestEvent(kind, what, request, { owner, actor, employee, requesterName }) {
  if (kind === 'leave') return emitEvent(`leave.${what}`, { owner, actor, employee: request.employee, record: { kind, id: request._id, label: employee?.employeeName }, data: { type: request.type, days: request.days, startDate: request.startDate, endDate: request.endDate } });
  if (kind === 'attendance') return emitEvent(`requests.attendance.${what}`, { owner, actor, employee: request.employee, record: { kind, id: request._id, label: employee?.employeeName }, data: { date: request.date, reason: request.reason } });
  if (kind === 'payroll') return emitEvent(`requests.payroll.${what}`, { owner, actor, record: { kind, id: request._id, label: employee?.employeeName }, data: { month: request.month } });
  return emitEvent(`expense.${what}`, {
    owner,
    actor,
    record: { kind, id: request._id, label: request.title },
    data: { requesterName: requesterName || request.requesterName, category: request.category, amount: request.amount, currency: request.currency },
    people: { requester: request.requestedBy },
  });
}

// A request now waits at `request.stage`.
function waitingEvent(kind, request, { owner, actor, employee }) {
  const requesterName = kind === 'expense' ? request.requesterName : employee?.employeeName;
  const labels = { leave: 'Leave for', attendance: 'Attendance correction for', payroll: 'Salary question from' };
  emitEvent('approvals.waiting', {
    owner,
    actor,
    record: { kind, id: request._id, label: labels[kind] ? `${labels[kind]} ${requesterName}` : request.title },
    data: { kind, stage: request.stage, requesterName },
    people: { approvers: request.stage === 'manager' ? employee?.manager : null },
  });
}

const payrollEvent = (what, run, { owner, actor }) => emitEvent(`payroll.${what}`, { owner, actor, record: { kind: 'payroll', id: run._id, label: run.month }, data: { month: run.month }, people: { preparer: run.createdBy } });

// The part of a project that automations may use: no rates, amounts or earnings.
function projectEvent(p) {
  return {
    record: { kind: 'project', id: p._id, label: p.name, link: `/dashboard/projects/${p._id}` },
    data: { status: p.status, stage: p.deliveryStage, health: p.healthStatus, priority: p.priority, platform: p.platform, clientName: p.clientName, deadline: p.deadline },
    people: { projectManagers: (p.projectManagers || []).map((m) => m._id || m) },
  };
}

const projectCreated = (project, by) => emitEvent('projects.created', { ...by, ...projectEvent(project) });
function projectChanged(before, project, by) {
  const changes = { status_changed: 'status', stage_changed: 'deliveryStage', health_changed: 'healthStatus' };
  for (const [what, path] of Object.entries(changes)) if (before && before[path] !== project[path]) emitEvent(`projects.${what}`, { ...by, ...projectEvent(project) });
}

module.exports = { projectEvent, projectCreated, projectChanged, employeeEvent, requestEvent, waitingEvent, payrollEvent };
