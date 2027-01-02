// People and HR, attendance and leave.
const Attendance = require('../../../models/Attendance');
const AttendanceCorrection = require('../../../models/AttendanceCorrection');
const Candidate = require('../../../models/Candidate');
const Designation = require('../../../models/Designation');
const DeskRequest = require('../../../models/DeskRequest');
const Employee = require('../../../models/Employee');
const EmployeeAsset = require('../../../models/EmployeeAsset');
const Holiday = require('../../../models/Holiday');
const JobOpening = require('../../../models/JobOpening');
const Journey = require('../../../models/Journey');
const Kpi = require('../../../models/Kpi');
const LeaveRequest = require('../../../models/LeaveRequest');
const PerformanceReview = require('../../../models/PerformanceReview');
const Policy = require('../../../models/Policy');
const PolicyAcknowledgement = require('../../../models/PolicyAcknowledgement');
const Punch = require('../../../models/Punch');
const Shift = require('../../../models/Shift');
const User = require('../../../models/User');
const { leaveDays, markLeave } = require('../../approvals');
const { MANAGER_ROLES } = require('../../roles');
const { forgetDevicePunches, recordPunches } = require('../../punches');
const { col, fail, full, is, may, notLater, own, parts, same, todayKey } = require('./kit');

const GROUP = 'People and HR';
const TIME = 'Attendance and leave';
const hr = is('hr');
const time = (user) => is('hr', 'admin')(user) && may(user, 'employees');
const managers = is(...MANAGER_ROLES);
const team = async (req) => Employee.find({ owner: req.companyOwnerId, manager: req.user._id }).distinct('_id');
// HR looks at every team, the other managers at their own.
const ofTeam = async (req) => (hr(req.user) ? own(req) : { ...own(req), employee: { $in: await team(req) } });

module.exports = [
  {
    key: 'employees', label: 'Employees', group: GROUP, model: Employee,
    about: 'People come in without a login. HR gives them one from their profile.',
    see: (user) => is('admin', 'hr', 'accountant')(user) && may(user, 'employees'),
    bring: time,
    same: ['employeeName'],
    // Two people can have the same name, but not the same CNIC.
    differ: (a, b) => { const [x, y] = [a, b].map((e) => String(e.cnic || '').replace(/\D/g, '')); return !!x && !!y && x !== y; },
    columns: [
      col('employeeName', 'Name'), col('designationRef', 'Designation', 'new need'), col('department', 'Department'), col('manager', 'Manager'), col('supervisor', 'Supervisor'),
      col('employmentType', 'Employment'), col('status', 'Status'), col('dateOfJoining', 'Joined'), col('probationEndsOn', 'Probation ends'), col('confirmedOn', 'Confirmed on', 'read'), col('shift', 'Shift'), col('workLocation', 'Work location'), col('worksRemotely', 'Works remotely'), col('deviceUserId', 'Device ID'),
      col('contactNumber', 'Phone'), col('email', 'Email'), col('companyEmail', 'Company email', 'read'), col('address', 'Address', 'home'), col('birthday', 'Birthday', 'home day'), col('emergencyName', 'Emergency contact', 'home'), col('emergencyPhone', 'Emergency phone', 'home'),
      col('cnic', 'CNIC', 'pay'), col('basicSalary', 'Monthly salary', 'pay'), col('bankName', 'Bank', 'pay'), col('bankAccountNumber', 'Account number', 'pay'), col('bankAccountTitle', 'Account title', 'pay'),
      col('notes', 'Notes'), col('lastWorkingDay', 'Last working day', 'read'), col('exitReason', 'Exit reason', 'read'),
    ],
    async check(doc, { isNew, req }) {
      if (isNew) {
        if (!doc.designationRef) throw fail(400, 'Write the designation');
        const designation = await Designation.findOne({ _id: doc.designationRef, ...own(req) }).lean();
        if (!designation?.active) throw fail(400, 'This designation is turned off');
        doc.designation = designation.name;
        doc.department ||= designation.department;
      }
      if (doc.isModified('manager') && doc.manager) {
        const manager = await User.findById(doc.manager).select('role employee').lean();
        if (!MANAGER_ROLES.includes(manager?.role)) throw fail(400, 'The manager needs the login of a manager');
        if (same(manager.employee, doc)) throw fail(400, 'Someone cannot be their own manager');
      }
      if (doc.isModified('status') && !isNew && doc.status === 'terminated') throw fail(400, 'Use Offboarding for somebody who leaves');
    },
    unique: ['deviceUserId'],
    async after(rows) {
      for (const { doc, before } of rows) {
        if (doc.deviceUserId === (before?.deviceUserId || '')) continue;
        if (before) await forgetDevicePunches(doc);
        await recordPunches(doc);
      }
    },
  },
  {
    key: 'designations', label: 'Designations', group: GROUP, model: Designation, see: hr, bring: full, same: ['name'],
    columns: [
      col('name', 'Name', 'new'), col('department', 'Department'), col('about', 'About'), col('role', 'Signs in as', 'new'), col('work', 'Kinds of work'), col('active', 'In use'),
      ...['reviews', 'bugs', 'testing', 'releases', 'notes'].map((a) => col(`access.${a}`, `Access to ${{ reviews: 'code reviews', notes: 'technical notes' }[a] || a}`)),
    ],
  },
  {
    key: 'shifts', label: 'Shifts', group: TIME, model: Shift, see: time, bring: time, same: ['name'],
    columns: [col('name', 'Name'), col('startTime', 'Starts'), col('endTime', 'Ends'), col('workingDays', 'Working days', 'weekdays'), col('graceMinutes', 'Late after (minutes)'), col('kind', 'Kind'), col('workMinutes', 'Minutes of work (flexible)'), col('breakStart', 'Break starts'), col('breakEnd', 'Break ends'), col('breakPaid', 'Break counts as work'), col('checkInFrom', 'Check-in from'), col('checkInUntil', 'Check-in until'), col('checkOutFrom', 'Check-out from'), col('checkOutUntil', 'Check-out until'), col('isDefault', 'Standard shift', 'read')],
    async after(rows, req) {
      if (!(await Shift.exists({ ...own(req), isDefault: true }))) await Shift.updateOne({ _id: rows[0].doc._id }, { isDefault: true });
    },
  },
  {
    key: 'holidays', label: 'Holidays', group: TIME, model: Holiday, days: 'startDate', see: time, bring: time, same: ['name', 'startDate'],
    columns: [col('name', 'Name'), col('startDate', 'First day', 'day'), col('endDate', 'Last day', 'day'), col('confirmed', 'Date is certain')],
  },
  {
    key: 'attendance', label: 'Attendance', group: TIME, model: Attendance, days: 'date', see: time, bring: time, same: ['employee', 'date'], upsert: true,
    about: 'A day that is already there is changed.',
    columns: [col('employee', 'Employee', 'new'), col('date', 'Day', 'new'), col('status', 'Status'), col('checkIn', 'In', 'time'), col('checkOut', 'Out', 'time'), col('lateMinutes', 'Minutes late'), col('note', 'Note'), col('source', 'Recorded by', 'read')],
    async check(doc, { req }) {
      notLater(doc.date, 'The day');
      if (doc.checkIn && doc.checkOut && doc.checkOut <= doc.checkIn) throw fail(400, 'They cannot leave before they came in');
      if (doc.correction && doc.isModified()) throw fail(400, 'This day was corrected with an approval. Change it under Corrections');
      if (doc.status !== 'leave') doc.leaveRequest = null;
      if (doc.status !== 'late') doc.lateMinutes = 0;
      doc.set({ source: 'hr', markedBy: req.user._id });
    },
  },
  {
    key: 'leave', label: 'Leave', group: TIME, model: LeaveRequest, days: 'startDate', see: time, bring: hr, same: ['employee', 'startDate', 'endDate', 'type'],
    about: 'For leave that was already answered. A new request is made on the Leave page.',
    changes: 'Leave that is in the ERP is changed under Approvals',
    columns: [col('employee', 'Employee'), col('type', 'Type'), col('startDate', 'First day', 'day'), col('endDate', 'Last day', 'day'), col('days', 'Working days'), col('status', 'Status'), col('reason', 'Reason'), col('reviewComment', 'Answer'), col('reviewedBy', 'Answered by', 'read'), col('createdAt', 'Asked on', 'read time')],
    start: () => ({ status: 'approved' }),
    async check(doc, { req }) {
      if (doc.status === 'pending') throw fail(400, 'Only leave that was already answered can come in');
      if (!(doc.startDate <= doc.endDate)) throw fail(400, 'Write the first and the last day');
      if (await LeaveRequest.exists({ employee: doc.employee, status: { $in: ['pending', 'approved'] }, startDate: { $lte: doc.endDate }, endDate: { $gte: doc.startDate } })) throw fail(400, 'They already have leave on these days');
      if (!doc.days) doc.days = (await leaveDays(doc)).length;
      doc.set({ reviewedBy: req.user._id, reviewedAt: new Date() });
    },
    async after(rows, req) {
      for (const { doc } of rows) if (doc.status === 'approved') await leaveDays(doc).then((days) => markLeave(doc, days, req.user)).catch(() => {}); // no working day in it
    },
  },
  {
    key: 'corrections', label: 'Attendance corrections', group: TIME, model: AttendanceCorrection, days: 'date', see: is('hr', 'accountant'), why: 'A correction is asked for and approved in the ERP.',
    columns: [col('employee', 'Employee'), col('date', 'Day'), col('reason', 'Reason'), col('note', 'Explanation'), col('before.status', 'Recorded status'), col('before.checkIn', 'Recorded in', 'time'), col('before.checkOut', 'Recorded out', 'time'), col('checkIn', 'Corrected in', 'time'), col('checkOut', 'Corrected out', 'time'), col('halfDay', 'Half day'), col('status', 'Status'), col('reviewedBy', 'Answered by'), col('reviewComment', 'Answer')],
  },
  {
    key: 'punches', label: 'Device scans', group: TIME, model: Punch, days: 'time', see: hr, why: 'Scans only come from the attendance device.',
    columns: [col('personId', 'Device ID'), col('personName', 'Name on the device'), col('time', 'Time', 'time')],
  },
  {
    key: 'given-property', label: 'Property given to employees', group: GROUP, model: EmployeeAsset, see: hr, bring: hr, same: ['employee', 'name', 'tag'],
    columns: [col('employee', 'Employee', 'new'), col('name', 'What'), col('tag', 'Serial number'), col('givenOn', 'Given on'), col('returnedOn', 'Returned on', 'day'), col('note', 'Note')],
  },
  {
    key: 'openings', label: 'Open positions', group: GROUP, model: JobOpening, see: hr, bring: hr, same: ['title', 'department', 'status'],
    columns: [
      col('title', 'Job title'), col('designation', 'Designation'), col('department', 'Department'), col('manager', 'Manager'), col('positions', 'People needed'), col('employmentType', 'Employment'), col('location', 'Location'), col('reason', 'Reason'), col('why', 'Why'), col('description', 'Description'), col('criteria', 'Scored on', 'lines'),
      col('neededBy', 'Needed by'), col('salaryMin', 'Salary from', 'pay'), col('salaryMax', 'Salary to', 'pay'), col('status', 'Status', 'new'), col('requestedBy', 'Asked by', 'read'),
    ],
    start: (req) => ({ status: 'open', requestedBy: req.user._id, openedAt: new Date() }),
    async check(doc, { isNew }) {
      if (isNew && ['with_hr', 'with_operations'].includes(doc.status)) throw fail(400, 'Ask for a new position on the Recruitment page');
    },
  },
  {
    key: 'candidates', label: 'Candidates', group: GROUP, model: Candidate, days: 'appliedOn', see: hr, bring: hr, same: ['opening', 'name', 'email'],
    columns: [
      col('name', 'Name'), col('opening', 'Position', 'new'), col('email', 'Email'), col('phone', 'Phone'), col('source', 'Found through'), col('referredBy', 'Referred by'), col('cvLink', 'CV link'), col('portfolioLink', 'Portfolio link'), col('noticeDays', 'Notice (days)'), col('expectedSalary', 'Expected salary', 'pay'), col('appliedOn', 'Applied on', 'day'),
      col('stage', 'Stage', 'new'), col('stageReason', 'Reason', 'new'), col('notes', 'Notes'), col('offer.status', 'Offer', 'read'), col('offer.salary', 'Offered salary', 'read pay'), col('offer.joiningDate', 'Joining date', 'read'),
    ],
    start: () => ({ appliedOn: todayKey() }),
    async check(doc, { isNew, req }) {
      if (!isNew) return;
      if (['offer', 'hired'].includes(doc.stage)) throw fail(400, 'An offer is made and approved on the Recruitment page');
      doc.stages = [{ stage: doc.stage, at: new Date(), by: req.user._id }];
    },
  },
  {
    key: 'journeys', label: 'Onboarding and offboarding', group: GROUP, model: Journey, days: 'date', see: hr, why: 'Its steps open logins and close them, so it is started on its own page.',
    columns: [col('employee', 'Employee'), col('kind', 'Kind'), col('date', 'Date'), col('status', 'Status'), parts('steps', 'Steps', ['title', 'assignee', 'due', 'doneAt', 'note']), col('exit.reason', 'Reason for leaving'), col('exit.details', 'Details')],
  },
  {
    key: 'policies', label: 'Policies', group: GROUP, model: Policy, see: hr, bring: hr, same: ['draft.title'],
    about: 'A policy comes in as a draft. It is published after approval.',
    changes: 'A policy is changed on the Policies page',
    columns: [
      ...[['title', 'Title'], ['category', 'Category'], ['summary', 'Summary'], ['body', 'Text'], ['departments', 'For departments'], ['mustConfirm', 'Has to be confirmed'], ['confirmWithinDays', 'Confirm within (days)'], ['reviewEveryMonths', 'Review every (months)']].map(([path, label]) => col(`draft.${path}`, label, '', { get: (doc) => (doc.current || doc.draft)?.[path] })),
      col('current.version', 'Version', 'read'), col('current.publishedAt', 'Published', 'read time'), col('archived', 'Archived', 'read'),
    ],
    start: (req) => ({ draft: {}, draftStatus: 'draft', draftBy: req.user._id }),
  },
  {
    key: 'policy-confirmations', label: 'Who confirmed a policy', group: GROUP, model: PolicyAcknowledgement, days: 'createdAt', see: hr, why: 'Everybody confirms a policy themselves.',
    columns: [col('policy', 'Policy'), col('version', 'Version'), col('employee', 'Employee'), col('createdAt', 'Confirmed', 'time')],
  },
  {
    key: 'kpis', label: 'KPIs', group: GROUP, model: Kpi, see: managers, bring: managers, same: ['manager', 'name'],
    scope: async (req) => ({ ...own(req), ...(!hr(req.user) && { manager: req.user._id }) }),
    columns: [col('name', 'KPI'), col('manager', 'Manager', 'new'), col('unit', 'Unit'), col('target', 'Target'), col('better', 'Better when'), col('source', 'Filled in by the ERP', 'read')],
    start: (req) => ({ manager: req.user._id }),
    async check(doc, { req }) {
      if (!full(req.user) && !same(doc.manager, req.user)) throw fail(400, 'You can only bring in the KPIs of your own team');
    },
  },
  {
    key: 'reviews', label: 'Performance reviews', group: GROUP, model: PerformanceReview, days: 'month', see: managers, bring: managers, scope: ofTeam, same: ['employee', 'month'],
    columns: [col('employee', 'Employee', 'new'), col('month', 'Month', 'new'), col('rating', 'Rating (1 to 5)'), col('comment', 'Comment'), col('shared', 'Shared with them'), parts('results', 'Results', ['name', 'value', 'target', 'unit'], 'read'), col('reviewedBy', 'Reviewed by', 'read')],
    start: (req) => ({ reviewedBy: req.user._id }),
    async check(doc, { req }) {
      if (!full(req.user) && !(await team(req)).some((id) => same(id, doc.employee))) throw fail(400, 'You only review your own team');
      if (same(doc.employee, req.user.employee)) throw fail(400, 'Nobody reviews themselves');
    },
  },
  {
    key: 'employee-requests', label: 'Employee requests', group: GROUP, model: DeskRequest, days: 'createdAt', see: is('hr', 'accountant', 'admin'), why: 'Requests are made and answered in the ERP.',
    scope: async (req) => ({ ...own(req), ...(!full(req.user) && { desk: { hr: 'hr', admin: 'operations' }[req.user.role] || 'accounts' }) }),
    columns: [col('desk', 'Sent to'), col('employee', 'Employee'), col('askedBy', 'Asked by'), col('topic', 'About'), col('title', 'Title'), col('urgent', 'Urgent'), col('status', 'Status'), col('dueDate', 'Due', 'day'), parts('messages', 'Messages', ['side', 'text', 'at']), col('createdAt', 'Asked on', 'time')],
  },
];
