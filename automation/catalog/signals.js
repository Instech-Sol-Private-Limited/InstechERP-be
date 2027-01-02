// What the ERP notices by itself: things that did not happen although they should have.
// A trigger with `afterOnly` can only be known afterwards, so it has no “before” and no “on the day”.
const Attendance = require('../../models/Attendance');
const AttendanceCorrection = require('../../models/AttendanceCorrection');
const Candidate = require('../../models/Candidate');
const CodeReview = require('../../models/CodeReview');
const Employee = require('../../models/Employee');
const Invoice = require('../../models/Invoice');
const Lead = require('../../models/Lead');
const LeaveRequest = require('../../models/LeaveRequest');
const PaymentStage = require('../../models/PaymentStage');
const Policy = require('../../models/Policy');
const PolicyAcknowledgement = require('../../models/PolicyAcknowledgement');
const Project = require('../../models/Project');
const ProjectAssignment = require('../../models/ProjectAssignment');
const ProjectPlan = require('../../models/ProjectPlan');
const ProjectTask = require('../../models/ProjectTask');
const ProjectUpdate = require('../../models/ProjectUpdate');
const Shift = require('../../models/Shift');
const Sprint = require('../../models/Sprint');
const TimeLog = require('../../models/TimeLog');
const User = require('../../models/User');
const { describe } = require('../../utils/accounts/invoices');
const { keyOf, linkTo, withStates } = require('../../utils/bd/stages');
const { addDays, companyTimeToDate, todayKey } = require('../../utils/calendar');
const { audienceOf, confirmBy } = require('../../utils/hr/policies');
const { companyMembers } = require('../../utils/projects/access');
const { describeProject } = require('../../utils/projects/events');
const { shiftLength, workingDaysOf } = require('../../utils/shifts');

const text = (key, label) => ({ key, label, type: 'text' });
const number = (key, label) => ({ key, label, type: 'number' });
const date = (key, label) => ({ key, label, type: 'date' });
const person = (e) => ({ kind: 'employee', id: e._id, label: e.employeeName });
const same = (a, b) => !!a && !!b && String(a._id || a) === String(b._id || b);
const has = (ids) => { const set = new Set(ids.map(String)); return (id) => set.has(String(id)); };
const dayRange = (day) => ({ $gte: new Date(`${day}T00:00:00Z`), $lt: new Date(`${addDays(day, 1)}T00:00:00Z`) });
const companyDay = (day) => ({ $gte: companyTimeToDate(`${day}T00:00:00`), $lt: companyTimeToDate(`${addDays(day, 1)}T00:00:00`) });

const managersGo = (page) => ({ project_manager: page, bd_manager: page, accountant: page, admin: page });
const ATTENDANCE = { group: 'Attendance', recordLabel: null, link: '/hr?tab=attendance', portalLink: '/portal?tab=attendance', roleLinks: managersGo('/dashboard/team') };
const PEOPLE = { group: 'Employees', recordLabel: null, link: '/hr?tab=employees', portalLink: '/portal?tab=overview', roleLinks: managersGo('/dashboard/team') };
const pages = (link, hidden) => ({ about: 'none', link, portalLink: link, roleLinks: Object.fromEntries(hidden.map((role) => [role, ''])) });
const MANAGERS = { key: 'projectManagers', label: "The project's managers" };
const PROJECT = { ...pages('/delivery?tab=overview', ['hr', 'accountant', 'bd_manager']), portalLink: '/portal?tab=work', group: 'Project delivery', recordLabel: 'Project name', people: [MANAGERS] };
const WON_BY = { key: 'bd', label: 'The BD who won the project' };

// ── Attendance ──────────────────────────────────────────────────────────────
// Each active person with their shift, for the day asked about.
async function staffOn(owner, day) {
  const [employees, shifts] = await Promise.all([
    Employee.find({ owner, status: 'active', $or: [{ dateOfJoining: null }, { dateOfJoining: { $lt: dayRange(day).$lt } }] }).select('employeeName shift').lean(),
    Shift.find({ owner }).lean(),
  ]);
  const usual = shifts.find((s) => s.isDefault);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return employees.map((e) => { const shift = shifts.find((s) => same(s, e.shift)) || usual; return { ...e, shift, works: workingDaysOf(shift).includes(weekday) }; });
}
// Holidays come with the attendance rules. Without that list, a day on which few people came counts as one.
async function isHoliday(owner, day) {
  let holidays;
  try {
    holidays = require('../../utils/holidays');
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
    return false;
  }
  return (await holidays.holidaysBetween(owner, day, day)).has(day);
}
const askedToCorrect = (owner, day) => AttendanceCorrection.find({ owner, date: day, status: 'pending' }).distinct('employee').then(has);

async function absent({ owner, day }) {
  if (await isHoliday(owner, day)) return [];
  const [staff, rows, regular, away, asked] = await Promise.all([
    staffOn(owner, day),
    Attendance.find({ owner, date: day }).select('employee checkIn checkOut').lean(),
    // People who never use attendance, or stopped long ago, are not missed.
    Attendance.find({ owner, date: { $gte: addDays(day, -30), $lt: day }, checkIn: { $ne: null } }).distinct('employee').then(has),
    LeaveRequest.find({ owner, status: { $in: ['approved', 'pending'] }, startDate: { $lte: day }, endDate: { $gte: day } }).distinct('employee').then(has),
    askedToCorrect(owner, day),
  ]);
  const onRecord = has(rows.map((r) => r.employee));
  const came = has(rows.filter((r) => r.checkIn || r.checkOut).map((r) => r.employee));
  const expected = staff.filter((e) => e.works && regular(e._id) && !away(e._id));
  // Closed, or the device has not sent this day yet: nobody gets blamed for that.
  if (expected.filter((e) => came(e._id)).length * 3 < expected.length) return [];
  return expected.filter((e) => !onRecord(e._id) && !asked(e._id)).map((e) => ({ employee: e._id, record: person(e), data: { date: day } }));
}

async function noCheckOut({ owner, day }) {
  const [staff, rows, asked] = await Promise.all([staffOn(owner, day), Attendance.find({ owner, date: day, checkIn: { $ne: null }, checkOut: null, status: { $nin: ['leave', 'absent'] } }).select('employee').lean(), askedToCorrect(owner, day)]);
  // A night shift ends the next day. Four hours are for overtime.
  const over = ({ shift }) => !shift || companyTimeToDate(`${day}T${shift.startTime}:00`).getTime() + (shiftLength(shift) + 240) * 60000 < Date.now();
  const open = has(rows.map((r) => r.employee));
  return staff.filter((e) => open(e._id) && !asked(e._id) && over(e)).map((e) => ({ employee: e._id, record: person(e), data: { date: day } }));
}

async function late({ owner, day }) {
  const rows = await Attendance.find({ owner, date: { $gte: `${day.slice(0, 7)}-01`, $lte: day }, status: 'late' }).select('employee date').lean();
  const today = has(rows.filter((r) => r.date === day).map((r) => r.employee));
  return (await staffOn(owner, day)).filter((e) => today(e._id)).map((e) => ({ employee: e._id, record: person(e), data: { date: day, times: rows.filter((r) => same(r.employee, e)).length } }));
}

// ── People ──────────────────────────────────────────────────────────────────
async function birthdays({ owner, day }) {
  const year = Number(day.slice(0, 4));
  const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
  const wanted = day.slice(5) === '02-28' && !leap ? ['02-28', '02-29'] : [day.slice(5)];
  return (await Employee.find({ owner, status: 'active', birthday: { $nin: ['', null] } }).select('employeeName birthday').lean()).filter((e) => wanted.includes(e.birthday.slice(5))).map((e) => ({ employee: e._id, record: person(e), data: {} }));
}

const DETAILS = [['contactNumber', 'phone number'], ['address', 'address'], ['birthday', 'birthday'], ['emergencyName', 'emergency contact'], ['emergencyPhone', 'phone number of the emergency contact']];
const missingDetails = async ({ owner, day }) => (await Employee.find({ owner, status: 'active', dateOfJoining: dayRange(day) }).select(['employeeName', ...DETAILS.map(([key]) => key)].join(' ')).lean())
  .map((e) => ({ employee: e._id, record: person(e), data: { missing: DETAILS.filter(([key]) => !e[key]).map(([, label]) => label).join(', ') } }))
  .filter((e) => e.data.missing);

async function unreadPolicies({ owner, day }) {
  const [policies, employees] = await Promise.all([Policy.find({ owner, archived: false, 'current.mustConfirm': true }).select('current').lean(), Employee.find({ owner, status: 'active' }).select('employeeName department dateOfJoining').lean()]);
  const due = policies.flatMap((p) => audienceOf(p.current, employees).filter((e) => confirmBy(p.current, e) === day).map((e) => ({ p, e })));
  if (!due.length) return [];
  const done = await PolicyAcknowledgement.find({ policy: { $in: due.map((d) => d.p._id) } }).select('policy version employee').lean();
  return due.filter(({ p, e }) => !done.some((a) => same(a.policy, p) && a.version === p.current.version && same(a.employee, e)))
    .map(({ p, e }) => ({ employee: e._id, record: { kind: 'policy', id: `${p._id}:${e._id}`, label: p.current.title }, data: {} }));
}

const OVER = ['hired', 'rejected', 'withdrawn'];
async function quietCandidates({ owner, day }) {
  const rows = await Candidate.find({ owner, stage: { $nin: OVER } }).select('name stages interviews opening offer.status createdAt').populate('opening', 'title status').lean();
  const last = (c) => todayKey(new Date(Math.max(c.createdAt, ...c.stages.map((s) => s.at || 0), ...c.interviews.filter((i) => i.status === 'planned').map((i) => i.at))));
  return rows.filter((c) => last(c) === day && c.offer?.status !== 'waiting').map((c) => ({ record: { kind: 'candidate', id: c._id, label: c.name }, data: { position: c.opening?.title || '' } }));
}

// ── Projects ────────────────────────────────────────────────────────────────
const running = async (owner) => Project.find({ user: { $in: await companyMembers(owner) }, status: 'active', deliveryStage: { $nin: ['delivered', 'support'] } }).select('name clientName projectManagers bd lastActivityAt createdAt').lean();
const withBd = (p, view, data) => { const d = describeProject(p, view, data); return { ...d, people: { ...d.people, bd: p.bd } }; };
// The newest date each project has in a list, as { id: date }.
const newest = async (Model, projects, field) => Object.fromEntries((await Model.aggregate([{ $match: { project: { $in: projects.map((p) => p._id) } } }, { $group: { _id: '$project', last: { $max: `$${field}` } } }])).map((r) => [String(r._id), r.last]));

async function quietProjects({ owner, day }) {
  const projects = await running(owner);
  const [tasks, updates, hours] = await Promise.all([newest(ProjectTask, projects, 'updatedAt'), newest(ProjectUpdate, projects, 'createdAt'), newest(TimeLog, projects, 'createdAt')]);
  return projects.filter((p) => todayKey(new Date(Math.max(p.createdAt, p.lastActivityAt || 0, tasks[p._id] || 0, updates[p._id] || 0, hours[p._id] || 0))) === day).map((p) => withBd(p, 'tasks', { clientName: p.clientName }));
}

async function quietClients({ owner, day }) {
  const projects = await running(owner);
  const [updates, plans] = await Promise.all([newest(ProjectUpdate, projects, 'day'), ProjectPlan.find({ project: { $in: projects.map((p) => p._id) } }).select('project agreedOn').lean()]);
  return projects.filter((p) => (updates[p._id] || plans.find((x) => same(x.project, p))?.agreedOn) === day).map((p) => withBd(p, 'updates', { clientName: p.clientName }));
}

async function openHandovers({ owner, day }) {
  const plans = await ProjectPlan.find({ owner, 'review.sentOn': day, 'review.acceptedOn': null, 'review.withBd': { $ne: true } }).select('project').populate('project', 'name clientName status projectManagers bd').lean();
  return plans.filter((p) => p.project?.status === 'active').map((p) => withBd(p.project, 'overview', { clientName: p.project.clientName }));
}

async function sprintsEnding({ owner, day }) {
  const sprints = await Sprint.find({ owner, status: 'active', endOn: day }).populate('project', 'name status projectManagers').lean();
  return Promise.all(sprints.filter((s) => s.project?.status === 'active').map(async (s) => {
    const d = describeProject(s.project, 'board', { sprint: s.name, left: await ProjectTask.countDocuments({ sprint: s._id, status: { $ne: 'done' } }) });
    return { ...d, record: { ...d.record, kind: 'sprint', id: s._id } };
  }));
}

async function lateReviews({ owner, day }) {
  const rows = await CodeReview.find({ owner, status: 'waiting', 'rounds.answerBy': day }).select('title author reviewer rounds').populate('project', 'name status projectManagers').lean();
  return rows.filter((r) => r.project?.status === 'active' && r.rounds.at(-1).answerBy === day)
    .map((r) => ({ record: { kind: 'review', id: r._id, label: r.title, link: `/development?tab=reviews&open=${r._id}` }, data: { project: r.project.name }, people: { author: r.author, reviewer: r.reviewer, projectManagers: r.project.projectManagers } }));
}

// Developers on a project who came to work and wrote no hours.
async function noHours({ owner, day }) {
  const developers = await User.find({ companyOwner: owner, role: 'developer', status: 'active', employee: { $ne: null } }).distinct('employee');
  const [came, busy, wrote] = await Promise.all([
    Attendance.find({ owner, date: day, employee: { $in: developers }, checkIn: { $ne: null } }).distinct('employee'),
    ProjectAssignment.find({ owner, employee: { $in: developers }, status: 'active' }).distinct('employee').then(has),
    TimeLog.find({ owner, employee: { $in: developers }, date: dayRange(day) }).distinct('employee').then(has),
  ]);
  return (await Employee.find({ _id: { $in: came.filter((id) => busy(id) && !wrote(id)) } }).select('employeeName').lean()).map((e) => ({ employee: e._id, record: person(e), data: { date: day } }));
}

// ── Clients and money ───────────────────────────────────────────────────────
async function quietLeads({ owner, day }) {
  const rows = await Lead.find({ owner, status: { $in: Lead.OPEN }, $or: [{ lastContactOn: day }, { lastContactOn: null, repliedOn: day }] }).lean();
  // A follow-up that is still to come has its own reminder.
  return rows.filter((l) => !(l.followUpOn >= todayKey()) && !(l.meetingOn >= todayKey())).map((l) => ({ record: { kind: 'lead', id: l._id, label: l.clientName, link: `/bd?tab=leads&open=${l._id}` }, data: { niche: l.niche, country: l.country, profile: l.profile }, people: { bd: l.bd } }));
}

async function unconfirmedPayments({ owner, day }) {
  const stages = await withStates(owner, await PaymentStage.find({ owner, payment: { $ne: null } }).lean());
  return stages.filter((s) => s.state === 'clearing' && (s.clearsOn || keyOf(s.payment.date)) === day)
    .map((s) => ({ record: { kind: 'payment_stage', id: s._id, label: s.title, link: linkTo(s.project) }, data: { project: s.project.name, clientName: s.project.clientName }, people: { bd: s.project.bd?._id || null } }));
}

const unsentInvoices = async ({ owner, day }) => (await Invoice.find({ owner, status: 'draft', createdAt: companyDay(day) }).lean()).map(describe);

const notify = (to, title, message = '') => ({ action: 'notify', config: { to, title, message } });
const task = (to, title, details, dueInDays) => ({ action: 'task', config: { to, title, details, dueInDays } });
const after = (days, time = '10:00') => ({ when: 'after', days, time });
const OPERATIONS = 'role:operations_manager';
const currency = { key: 'currency', label: 'Currency', type: 'choice', options: ['PKR', 'USD'].map((value) => ({ value, label: value })) };

module.exports = {
  triggers: [
    { ...ATTENDANCE, key: 'hr.attendance.absent', kind: 'date', afterOnly: true, label: 'Someone did not come and has no leave', fields: [date('date', 'Day')], find: absent },
    { ...ATTENDANCE, key: 'hr.attendance.no_checkout', kind: 'date', afterOnly: true, label: 'Someone did not check out', fields: [date('date', 'Day')], find: noCheckOut },
    { ...ATTENDANCE, key: 'hr.attendance.late', kind: 'date', afterOnly: true, label: 'Someone came late', fields: [date('date', 'Day'), number('times', 'How often this month')], find: late },
    { ...PEOPLE, key: 'people.birthday', kind: 'date', label: 'Birthday', find: birthdays },
    { ...PEOPLE, key: 'people.details_missing', kind: 'date', afterOnly: true, label: 'Someone new has not filled in their details', fields: [text('missing', 'What is missing')], portalLink: '/portal?tab=account', find: missingDetails },
    { group: 'Policies', recordLabel: 'Policy', link: '/hr?tab=policies', portalLink: '/portal?tab=policies', roleLinks: managersGo('/portal?tab=policies'), key: 'hr.policy.unread', kind: 'date', label: 'The last day to confirm a policy', find: unreadPolicies },
    { ...pages('/hr?tab=recruitment', []), roleLinks: managersGo('/dashboard/hiring'), group: 'Recruitment', recordLabel: 'Candidate', key: 'hr.candidate.quiet', kind: 'date', afterOnly: true, label: 'Nothing happens with a candidate', fields: [text('position', 'Position')], find: quietCandidates },

    { ...PROJECT, key: 'pm.project.quiet', kind: 'date', afterOnly: true, label: 'Nobody works on a project', fields: [text('clientName', 'Client')], find: quietProjects },
    { ...PROJECT, key: 'pm.client.quiet', kind: 'date', afterOnly: true, label: 'A client has not had an update', fields: [text('clientName', 'Client')], find: quietClients },
    { ...PROJECT, key: 'pm.handover.open', kind: 'date', afterOnly: true, label: 'A handover is not accepted', fields: [text('clientName', 'Client')], people: [MANAGERS, WON_BY], roleLinks: { hr: '', accountant: '' }, portalLink: '/delivery?tab=projects', find: openHandovers },
    { ...PROJECT, key: 'pm.sprint.ends', kind: 'date', label: 'A sprint ends', fields: [text('sprint', 'Sprint'), number('left', 'Tasks not finished')], find: sprintsEnding },

    { ...pages('/development?tab=reviews', ['hr', 'accountant', 'bd_manager']), group: 'Code reviews', recordLabel: 'Review', key: 'dev.review.late', kind: 'date', label: 'A code review should be answered', fields: [text('project', 'Project')], people: [{ key: 'author', label: 'Whoever wrote the code' }, { key: 'reviewer', label: 'Whoever reviews it' }, MANAGERS], find: lateReviews },
    { ...ATTENDANCE, group: 'Time', portalLink: '/portal?tab=work', key: 'dev.hours.missing', kind: 'date', afterOnly: true, label: 'A developer wrote no hours', fields: [date('date', 'Day')], find: noHours },

    { ...pages('/bd?tab=leads', ['hr', 'accountant', 'project_manager']), group: 'Clients and leads', recordLabel: 'Client', key: 'bd.lead.quiet', kind: 'date', afterOnly: true, label: 'Nobody is in touch with a lead', fields: [text('niche', 'Niche'), text('country', 'Country'), text('profile', 'Profile')], people: [{ key: 'bd', label: 'The BD whose client it is' }], find: quietLeads },
    { ...pages('/delivery?tab=projects', ['hr']), roleLinks: { hr: '', accountant: '/accounts?tab=clients' }, group: 'Client payments', recordLabel: 'Payment', key: 'bd.payment.unconfirmed', kind: 'date', afterOnly: true, label: 'A payment should have arrived and is not confirmed', fields: [text('project', 'Project'), text('clientName', 'Client')], people: [WON_BY], find: unconfirmedPayments },
    { ...pages('/accounts?tab=invoices', ['hr', 'admin', 'project_manager', 'bd_manager']), portalLink: '', group: 'Invoices', recordLabel: 'Client', key: 'accounts.invoice.unsent', kind: 'date', afterOnly: true, label: 'An invoice is still a draft', fields: [text('client', 'Client'), number('amount', 'Amount'), currency, date('dueDate', 'Due date')], find: unsentInvoices },
  ],
  templates: [
    { key: 'see-absent', group: 'Attendance', name: 'Absent without leave', description: 'The next morning, asks the employee to apply for leave or correct the day, and tells their manager and HR.', trigger: { key: 'hr.attendance.absent', config: after(1) }, steps: [notify(['employee'], 'You were not at work on {{date}}', 'Apply for leave, or ask for a correction if you were there.'), notify(['manager', 'role:hr'], '{{employee.name}} was absent on {{date}}', 'There is no leave for that day. They have been asked about it.')] },
    { key: 'see-checkout', group: 'Attendance', name: 'Forgot to check out', description: 'The next morning, asks the employee to correct the day before salaries are made.', trigger: { key: 'hr.attendance.no_checkout', config: after(1) }, steps: [notify(['employee'], 'You did not check out on {{date}}', 'Ask for a correction under My attendance, so your hours are right.')] },
    { key: 'see-late', group: 'Attendance', name: 'Late three times in a month', description: 'Tells the employee, and asks their manager to talk to them, at the third time.', trigger: { key: 'hr.attendance.late', config: after(1) }, conditions: [{ field: 'times', op: 'is', value: 3 }], steps: [notify(['employee'], 'You came late three times this month', 'Talk to your manager if something makes it hard to be on time.'), task(['manager'], 'Talk to {{employee.name}} about being late', 'It was the third time this month on {{date}}. Ask first what is behind it.', 2)] },
    { key: 'see-birthday', group: 'Employees', name: 'Birthday wish', description: 'Congratulates people on their birthday. Nobody else is told, because not everybody wants that.', trigger: { key: 'people.birthday', config: { when: 'on', time: '09:00' } }, steps: [notify(['employee'], 'Happy birthday, {{employee.name}}', 'All the best from the whole team.')] },
    { key: 'see-details', group: 'Employees', name: 'Details still missing', description: 'A week after somebody joined, asks them for what is still empty.', trigger: { key: 'people.details_missing', config: after(7) }, steps: [notify(['employee'], 'Please complete your details', 'Still missing under My account: {{missing}}.')] },
    { key: 'see-policy', group: 'Policies', name: 'Policy not confirmed yet', description: 'Reminds only the people who have not confirmed it, on the last day.', trigger: { key: 'hr.policy.unread', config: { when: 'on', time: '10:00' } }, steps: [notify(['employee'], 'Last day to confirm: {{record}}', 'Please read it and confirm in your portal.')] },
    { key: 'see-policy-late', group: 'Policies', name: 'Policy is overdue', description: 'Three days later, tells the employee again and their manager.', trigger: { key: 'hr.policy.unread', config: after(3) }, steps: [notify(['employee'], 'Please confirm now: {{record}}', 'The last day was three days ago.'), notify(['manager'], '{{employee.name}} has not confirmed {{record}}', 'The last day was three days ago.')] },
    { key: 'see-candidate', group: 'Recruitment', name: 'Candidate is waiting', description: 'Tells HR when nothing has happened with a candidate for five days.', trigger: { key: 'hr.candidate.quiet', config: after(5) }, steps: [notify(['role:hr'], '{{record}} has been waiting for five days', 'Position: {{position}}. Plan the next step, or tell them no.')] },

    { key: 'see-project', group: 'Project delivery', name: 'Project is standing still', description: 'Asks the project managers after five days without hours, tasks or updates.', trigger: { key: 'pm.project.quiet', config: after(5) }, steps: [notify(['person:projectManagers'], 'Nothing has happened on {{record}} for five days', 'Plan the next tasks, or pause the project if it is waiting for the client.')] },
    { key: 'see-client', group: 'Project delivery', name: 'Client has not heard from us', description: 'Reminds the project managers ten days after the last client update.', trigger: { key: 'pm.client.quiet', config: after(10) }, steps: [notify(['person:projectManagers'], 'Send {{clientName}} an update', 'The last one on {{record}} was ten days ago.')] },
    { key: 'see-handover', group: 'Project delivery', name: 'Handover is not accepted', description: 'After two days, reminds the project managers and tells the Operations Manager.', trigger: { key: 'pm.handover.open', config: after(2) }, steps: [notify(['person:projectManagers', OPERATIONS], 'Accept the handover: {{record}}', 'It has been waiting for two days. Accept it, or ask BD what is missing.')] },
    { key: 'see-sprint', group: 'Project delivery', name: 'Sprint ends tomorrow', description: 'Tells the project managers how many tasks are not finished.', trigger: { key: 'pm.sprint.ends', config: { when: 'before', days: 1, time: '10:00' } }, steps: [notify(['person:projectManagers'], '{{sprint}} ends tomorrow: {{record}}', 'Tasks not finished: {{left}}.')] },
    { key: 'see-late-project', group: 'Projects', name: 'Project is late', description: 'The day after the deadline, asks the project managers for a new date and tells the Operations Manager.', trigger: { key: 'projects.deadline', config: after(1) }, conditions: [{ field: 'stage', op: 'is_not', value: 'delivered' }, { field: 'stage', op: 'is_not', value: 'support' }], steps: [task(['person:projectManagers'], 'Agree a new date for {{record}}', 'It was due on {{deadline}}. Tell the client first, then change the deadline with its reason.', 1), notify([OPERATIONS], '{{record}} is late', 'It was due on {{deadline}}. Stage: {{stage}}.')] },

    { key: 'see-review', group: 'Code reviews', name: 'Code review is late', description: 'Reminds the reviewer the day after the answer was needed.', trigger: { key: 'dev.review.late', config: after(1) }, steps: [notify(['person:reviewer'], 'Review is late: {{record}}', 'Project: {{project}}. Somebody is waiting for it.')] },
    { key: 'see-hours', group: 'Time', name: 'Hours are missing', description: 'The next morning, reminds developers who came to work and wrote no hours.', trigger: { key: 'dev.hours.missing', config: after(1, '10:30') }, steps: [notify(['employee'], 'Add your hours for {{date}}', 'You were at work, and no hours are written down yet.')] },

    { key: 'see-lead', group: 'Clients and leads', name: 'Lead has gone quiet', description: 'Reminds the BD after four days without contact, when no follow-up is planned.', trigger: { key: 'bd.lead.quiet', config: after(4) }, steps: [notify(['person:bd'], 'Get back to {{record}}', 'You were last in touch four days ago, and nothing is planned.')] },
    { key: 'see-payment', group: 'Client payments', name: 'Payment is not confirmed', description: 'Asks Accounts to check, two days after a client payment should have arrived.', trigger: { key: 'bd.payment.unconfirmed', config: after(2) }, steps: [notify(['role:accountant'], 'Did this payment arrive? {{project}}', '{{record}}, from {{clientName}}. Confirm it under Accounts once it is there.')] },
    { key: 'see-draft', group: 'Invoices', name: 'Invoice is still a draft', description: 'Reminds Accounts after three days.', trigger: { key: 'accounts.invoice.unsent', config: after(3) }, steps: [notify(['role:accountant'], 'Send or delete the draft for {{client}}', 'It has been a draft for three days.')] },
    { key: 'see-repeated-invoice', group: 'Invoices', name: 'Repeated invoice is ready', description: 'Tells Accounts that an invoice was prepared and has to be checked and sent.', trigger: { key: 'accounts.invoice.drafted' }, steps: [notify(['role:accountant'], 'Check and send the invoice for {{client}}', 'The ERP prepared it, because it repeats.')] },
    { key: 'see-repeated-bill', group: 'Bills', name: 'Repeated bill is entered', description: 'Tells Accounts that a bill was entered again and when it is due.', trigger: { key: 'accounts.bill.repeated' }, steps: [notify(['role:accountant'], 'Entered again: {{record}}', 'Due on {{dueDate}}. Change the amount if it is different this time.')] },
    { key: 'see-late-bill', group: 'Bills', name: 'Bill is overdue', description: 'Tells Accounts and the Operations Manager the day after a bill was due.', trigger: { key: 'accounts.bill.due', config: after(1) }, steps: [notify(['role:accountant', OPERATIONS], 'Overdue: {{record}}', 'Supplier: {{supplier}}. It was due on {{dueDate}}.')] },

    { key: 'see-probation', group: 'Joining', name: 'Probation ended without a decision', description: 'Asks HR the day after to confirm, extend or end it.', trigger: { key: 'hr.probation.ends', config: after(1) }, steps: [task(['role:hr'], 'Decide on the probation of {{employee.name}}', 'It ended yesterday and nothing is on record. Confirm, extend or end it, and give it in writing.', 1)] },
    { key: 'see-last-day', group: 'Leaving', name: 'Last working day', description: 'Reminds HR and the manager, so that access ends the same day.', trigger: { key: 'hr.offboarding.last_day', config: { when: 'on', time: '09:00' } }, steps: [notify(['manager'], '{{employee.name}} works their last day today', 'Check that the handover is finished, and say goodbye.'), task(['role:hr'], 'Close the access of {{employee.name}}', 'Their mailbox at Hostinger, chat, code, servers and the attendance device. Change passwords they shared with others.', 0)] },
    { key: 'see-away', group: 'Leave', name: 'Somebody is away from tomorrow', description: 'Reminds their manager the day before leave starts.', trigger: { key: 'leave.starts', config: { when: 'before', days: 1, time: '12:00' } }, steps: [notify(['manager'], '{{employee.name}} is away from tomorrow', '{{startDate}} to {{endDate}}. Ask today who takes over what cannot wait.')] },

    { key: 'day-summary', group: 'Time', name: 'Your day, every morning', description: 'Sends everybody what waits for them today: approvals, tasks, meetings, interviews and follow-ups. Nothing to people on leave or with nothing to do.', trigger: { key: 'schedule', config: { every: 'weekday', time: '09:00' } }, steps: [{ action: 'day', config: { to: ['superadmin', 'operations_manager', 'hr', 'accountant', 'project_manager', 'bd_manager', 'admin', 'developer', 'bd', 'employee'].map((role) => `role:${role}`), email: false } }] },
  ],
};
