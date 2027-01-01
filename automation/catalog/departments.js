// What joins the departments: requests nobody answers, and ready-made messages for every handover that had none.
// automation/flows.js says which of these, and which of the other files' templates, are on from the start.
const ManagerReport = require('../../models/ManagerReport');
const Employee = require('../../models/Employee');
const User = require('../../models/User');
const { MODELS } = require('../../utils/approvals');
const { STAGE_ROLE } = require('../../utils/approvalStages');
const { todayKey } = require('../../utils/calendar');
const { KIND_NAMES, PAGE, receiversOf } = require('../../utils/management/reports');

const LABELS = { leave: 'Leave for', attendance: 'Attendance correction for', payroll: 'Salary question from' };
const KINDS = [['leave', 'Leave'], ['expense', 'Expense'], ['attendance', 'Attendance correction'], ['payroll', 'Salary question']];
const STAGE_NAMES = [['manager', 'Manager'], ['hr', 'HR'], ['accounts', 'Accounts'], ['operations', 'Operations Manager']];
const options = (list) => list.map(([value, label]) => ({ value, label }));
const text = (key, label) => ({ key, label, type: 'text' });

// The day a request reached the step it is at now.
const reachedOn = (r) => todayKey(new Date(Math.max(r.createdAt, ...r.steps.map((s) => (s.at ? new Date(s.at) : 0)))));

const notify = (to, title, message = '') => ({ action: 'notify', config: { to, title, message } });
const task = (to, title, details, dueInDays) => ({ action: 'task', config: { to, title, details, dueInDays } });
const OPERATIONS = 'role:operations_manager';

module.exports = {
  triggers: [
    {
      key: 'approvals.open', kind: 'date', group: 'Approvals', label: 'A request still has no answer', about: 'none', recordLabel: 'Request', link: '/dashboard/approvals',
      fields: [{ key: 'kind', label: 'Kind of request', type: 'choice', options: options(KINDS) }, { key: 'stage', label: 'Step', type: 'choice', options: options(STAGE_NAMES) }, text('requesterName', 'Who asked')],
      people: [{ key: 'approvers', label: 'Whoever has to answer it' }],
      async find({ owner, day }) {
        const [found, staff] = await Promise.all([
          Promise.all(KINDS.map(async ([kind]) => (await MODELS[kind].find({ owner, status: 'pending', stage: { $ne: null } }).lean()).filter((r) => reachedOn(r) === day).map((r) => ({ ...r, kind })))),
          User.find({ companyOwner: owner, role: { $in: Object.values(STAGE_ROLE) }, status: 'active' }).select('role').lean(),
        ]);
        const rows = found.flat();
        const people = await Employee.find({ _id: { $in: rows.map((r) => r.employee).filter(Boolean) } }).select('employeeName manager').lean();
        return rows.map((r) => {
          const employee = people.find((p) => String(p._id) === String(r.employee));
          const requesterName = r.kind === 'expense' ? r.requesterName : employee?.employeeName;
          return {
            record: { kind: r.kind, id: r._id, label: LABELS[r.kind] ? `${LABELS[r.kind]} ${requesterName}` : r.title },
            data: { kind: r.kind, stage: r.stage, requesterName },
            people: { approvers: r.stage === 'manager' ? employee?.manager : staff.filter((u) => u.role === STAGE_ROLE[r.stage]).map((u) => u._id) },
          };
        });
      },
    },
    {
      key: 'management.report.due', kind: 'date', group: 'Reports and requests', label: 'A report or request needs its answer', about: 'none', recordLabel: 'Title', link: PAGE,
      fields: [text('kind', 'What it is'), text('from', 'Who wrote it')],
      people: [{ key: 'receivers', label: 'Whoever has to answer it' }],
      find: async ({ owner, day }) => Promise.all((await ManagerReport.find({ owner, status: 'open', waiting: 'to', due: day }).populate('by', 'name').lean()).map(async (r) => ({
        // What was meant for the Super Admin alone keeps its title to itself.
        record: { kind: 'report', id: r._id, label: r.to === 'superadmin' ? `A report from ${r.by?.name || 'a manager'}` : r.title, link: `${PAGE}?open=${r._id}` },
        data: { kind: KIND_NAMES[r.kind], from: r.by?.name },
        people: { receivers: await receiversOf(r) },
      }))),
    },
  ],
  templates: [
    { key: 'flow-late-approval', group: 'Approvals', name: 'Request without an answer', description: 'After two days, reminds whoever has to answer and tells the Operations Manager.', trigger: { key: 'approvals.open', config: { when: 'after', days: 2, time: '10:00' } }, steps: [notify(['person:approvers', OPERATIONS], 'Still waiting: {{record}}', 'Asked by {{requesterName}}. It has been with {{stage}} for two days.')] },
    { key: 'flow-late-report', group: 'Reports and requests', name: 'Report without an answer', description: 'The day after an answer was needed, reminds whoever it is for and brings it to the Super Admin.', trigger: { key: 'management.report.due', config: { when: 'after', days: 1, time: '10:00' } }, steps: [notify(['person:receivers', 'role:superadmin'], 'No answer yet: {{record}}', '{{kind}} from {{from}}. An answer was needed yesterday.')] },
    { key: 'flow-weekly-report', group: 'Reports and requests', name: 'Weekly report from every manager', description: 'Asks the managers every Friday for an update. The ERP fills in their numbers.', trigger: { key: 'schedule', config: { every: 'week', weekday: 5, time: '15:00' } }, steps: ['project_manager', 'bd_manager', 'hr', 'accountant'].map((role) => task([`role:${role}`], 'Send your weekly update', 'Open Reports and requests, and choose Update. Your numbers are filled in already.', 0)) },

    { key: 'flow-leave-no', group: 'Leave', name: 'Tell people their leave is not approved', description: 'Notifies the employee when leave is rejected or taken back.', trigger: { key: 'leave.rejected' }, steps: [notify(['employee'], 'Your leave was not approved', '{{startDate}} to {{endDate}}. The reason is under My leave.')] },
    { key: 'flow-leave-tasks', group: 'Leave', name: 'Leave that clashes with work', description: 'Tells the project managers when somebody has tasks due while they are away. Says nothing otherwise.', trigger: { key: 'leave.approved' }, steps: [notify(['person:taskManagers'], '{{employee.name}} has tasks due while on leave', 'Away {{startDate}} to {{endDate}}. Move these tasks or give them to somebody else.')] },
    { key: 'flow-money-yes', group: 'Expense requests', name: 'Approved expense goes to Accounts', description: 'Tells Accounts what to pay, and whoever asked that it is approved.', trigger: { key: 'expense.approved' }, steps: [notify(['role:accountant'], 'Approved, ready to pay: {{record}}', 'Asked by {{requesterName}}. It is already in Expenses.'), notify(['person:requester'], 'Approved: {{record}}', 'Accounts pays it next.')] },
    { key: 'flow-money-no', group: 'Expense requests', name: 'Tell people their expense is not approved', description: 'Notifies whoever asked.', trigger: { key: 'expense.rejected' }, steps: [notify(['person:requester'], 'Not approved: {{record}}', 'The reason is with your request.')] },

    { key: 'flow-position-asked', group: 'Recruitment', name: 'Manager needs a new colleague', description: 'Tells HR as soon as a manager asks for a position.', trigger: { key: 'hr.opening.requested' }, steps: [notify(['role:hr'], 'New position asked for: {{record}}', 'Asked by {{actor}}, for {{department}}.')] },
    { key: 'flow-position-passed', group: 'Recruitment', name: 'Position needs the last yes', description: 'Tells the Operations Manager when HR passes a position on.', trigger: { key: 'hr.opening.passed' }, steps: [notify([OPERATIONS], 'Position to approve: {{record}}', 'For {{department}}. HR has looked at it.')] },
    { key: 'flow-position-open', group: 'Recruitment', name: 'Position is open', description: 'Tells the manager who asked, and HR, that hiring can start.', trigger: { key: 'hr.opening.approved' }, steps: [notify(['person:requester', 'role:hr'], 'Approved: {{record}}', 'Hiring can start.')] },
    { key: 'flow-position-no', group: 'Recruitment', name: 'Position is turned down', description: 'Tells the manager who asked.', trigger: { key: 'hr.opening.rejected' }, steps: [notify(['person:requester'], 'Not approved: {{record}}', 'The reason is with the position.')] },
    { key: 'flow-offer', group: 'Recruitment', name: 'Job offer needs approval', description: 'Tells the Operations Manager.', trigger: { key: 'hr.offer.waiting' }, steps: [notify([OPERATIONS], 'Job offer to approve: {{record}}', 'For {{position}}. Prepared by {{actor}}.')] },
    { key: 'flow-offer-yes', group: 'Recruitment', name: 'Job offer is approved', description: 'Tells whoever prepared it that it can be sent.', trigger: { key: 'hr.offer.approved' }, steps: [notify(['person:preparer'], 'Offer approved: {{record}}', 'For {{position}}. Send it to the candidate now.')] },
    { key: 'flow-offer-no', group: 'Recruitment', name: 'Job offer is sent back', description: 'Tells whoever prepared it.', trigger: { key: 'hr.offer.returned' }, steps: [notify(['person:preparer'], 'Change the offer: {{record}}', '{{actor}} wrote down what has to change.')] },
    { key: 'flow-login', group: 'Logins', name: 'Login or role needs approval', description: 'Tells the Operations Manager and the Super Admin when a designation gives more access than HR may hand out.', trigger: { key: 'hr.login.waiting' }, steps: [notify([OPERATIONS, 'role:superadmin'], 'Access to approve: {{employee.name}}', 'Asked by {{actor}}. Designation: {{employee.designation}}.')] },
    { key: 'flow-login-yes', group: 'Logins', name: 'Login or role is approved', description: 'Tells whoever asked for it.', trigger: { key: 'hr.login.approved' }, steps: [notify(['person:asker'], 'Access approved: {{employee.name}}', 'The login works now.')] },
    { key: 'flow-login-no', group: 'Logins', name: 'Login or role is not approved', description: 'Tells whoever asked for it.', trigger: { key: 'hr.login.declined' }, steps: [notify(['person:asker'], 'Access not approved: {{employee.name}}', 'Talk to the Operations Manager, or choose another designation.')] },
    { key: 'flow-joining', group: 'Joining', name: 'Somebody is joining', description: 'Tells their manager and Accounts, so both can prepare.', trigger: { key: 'hr.onboarding.started' }, steps: [notify(['manager', 'role:accountant'], '{{employee.name}} joins on {{date}}', 'Designation: {{employee.designation}}. Your steps are under Joining and leaving.')] },
    { key: 'flow-leaving', group: 'Leaving', name: 'Somebody is leaving', description: 'Tells their manager, Accounts and the Operations Manager on the day it is known.', trigger: { key: 'hr.offboarding.started' }, steps: [notify(['manager'], '{{employee.name}} leaves on {{date}}', 'Their open work and your steps are under Joining and leaving. You can give all of it to somebody else there.'), notify(['role:accountant', OPERATIONS], '{{employee.name}} leaves on {{date}}', 'Designation: {{employee.designation}}. The final settlement follows after the last day.')] },
    { key: 'flow-policy', group: 'Policies', name: 'Policy needs approval', description: 'Tells the Operations Manager.', trigger: { key: 'hr.policy.sent_for_approval' }, steps: [notify([OPERATIONS], 'Policy to approve: {{record}}', 'Sent by {{actor}}.')] },
    { key: 'flow-policy-back', group: 'Policies', name: 'Policy is sent back', description: 'Tells whoever wrote it.', trigger: { key: 'hr.policy.returned' }, steps: [notify(['person:writer'], 'Change the policy: {{record}}', '{{actor}} wrote down what has to change.')] },

    { key: 'flow-salary-attendance', group: 'Payroll', name: 'Attendance ready for salaries', description: 'On the 23rd, asks HR to settle open leave and attendance, two days before Accounts prepares the sheet.', trigger: { key: 'schedule', config: { every: 'month', monthDay: 23, time: '09:00' } }, steps: [task(['role:hr'], 'Get attendance ready for salaries', 'The Salaries page lists what is still open: leave, corrections, and people without a salary or bank account.', 2)] },
    { key: 'flow-sheet-sent', group: 'Payroll', name: 'Salary sheet needs approval', description: 'Tells the Operations Manager.', trigger: { key: 'payroll.submitted' }, steps: [notify([OPERATIONS], 'Salary sheet to approve: {{month}}', 'Sent by {{actor}}.')] },
    { key: 'flow-sheet-back', group: 'Payroll', name: 'Salary sheet is sent back', description: 'Tells whoever prepared it.', trigger: { key: 'payroll.changes_requested' }, steps: [notify(['person:preparer'], 'Change the salary sheet: {{month}}', '{{actor}} wrote down what has to change.')] },
    { key: 'flow-sheet-yes', group: 'Payroll', name: 'Salaries can be paid', description: 'Tells Accounts as soon as the sheet is approved.', trigger: { key: 'payroll.approved' }, steps: [notify(['person:preparer', 'role:accountant'], 'Salaries approved: {{month}}', 'They can be paid now.')] },
    { key: 'flow-bill-yes', group: 'Bills', name: 'Bill is approved', description: 'Tells whoever entered it that it can be paid.', trigger: { key: 'accounts.bill.approved' }, steps: [notify(['person:recorder'], 'Approved: {{record}}', 'Pay it by {{dueDate}}.')] },
    { key: 'flow-bill-no', group: 'Bills', name: 'Bill is not approved', description: 'Tells whoever entered it.', trigger: { key: 'accounts.bill.rejected' }, steps: [notify(['person:recorder'], 'Not approved: {{record}}', 'The reason is with the bill.')] },
    { key: 'flow-loan', group: 'Advances and loans', name: 'Advance or loan needs approval', description: 'Tells the Operations Manager.', trigger: { key: 'accounts.loan.waiting' }, steps: [notify([OPERATIONS], '{{kind}} to approve for {{employee.name}}', 'Prepared by {{actor}}.')] },
    { key: 'flow-loan-yes', group: 'Advances and loans', name: 'Advance or loan is approved', description: 'Tells Accounts that it can be paid out.', trigger: { key: 'accounts.loan.approved' }, steps: [notify(['person:preparer', 'role:accountant'], '{{kind}} approved for {{employee.name}}', 'It can be paid out now.')] },
    { key: 'flow-loan-no', group: 'Advances and loans', name: 'Advance or loan is not approved', description: 'Tells whoever prepared it.', trigger: { key: 'accounts.loan.rejected' }, steps: [notify(['person:preparer'], '{{kind}} not approved for {{employee.name}}', 'The reason is with the request.')] },
    { key: 'flow-borrowed', group: 'Company loans', name: 'Company loan needs approval', description: 'Tells the Operations Manager.', trigger: { key: 'accounts.borrowed.waiting' }, steps: [notify([OPERATIONS], 'Company loan to approve: {{record}}', 'Prepared by {{actor}}.')] },
    { key: 'flow-borrowed-yes', group: 'Company loans', name: 'Company loan is approved', description: 'Tells Accounts.', trigger: { key: 'accounts.borrowed.approved' }, steps: [notify(['person:preparer', 'role:accountant'], 'Company loan approved: {{record}}', 'Record the money once it is in the bank.')] },
    { key: 'flow-borrowed-no', group: 'Company loans', name: 'Company loan is not approved', description: 'Tells whoever prepared it.', trigger: { key: 'accounts.borrowed.rejected' }, steps: [notify(['person:preparer'], 'Company loan not approved: {{record}}', 'The reason is with the loan.')] },
    { key: 'flow-settlement', group: 'Final settlements', name: 'Final settlement needs approval', description: 'Tells the Operations Manager.', trigger: { key: 'accounts.settlement.waiting' }, steps: [notify([OPERATIONS], 'Final settlement to approve: {{employee.name}}', 'Last working day: {{lastDay}}.')] },
    { key: 'flow-settlement-yes', group: 'Final settlements', name: 'Final settlement is approved', description: 'Tells Accounts that it can be paid.', trigger: { key: 'accounts.settlement.approved' }, steps: [notify(['person:preparer', 'role:accountant'], 'Final settlement approved: {{employee.name}}', 'It can be paid now.')] },
    { key: 'flow-settlement-no', group: 'Final settlements', name: 'Final settlement is sent back', description: 'Tells whoever prepared it.', trigger: { key: 'accounts.settlement.rejected' }, steps: [notify(['person:preparer'], 'Change the final settlement: {{employee.name}}', '{{actor}} wrote down what has to change.')] },
    { key: 'flow-settled', group: 'Final settlements', name: 'Final settlement is paid', description: 'Tells HR, who can then give the experience letter.', trigger: { key: 'accounts.settlement.paid' }, steps: [notify(['role:hr'], 'Final settlement of {{employee.name}} is paid', 'The experience letter can be given now.')] },
    { key: 'flow-month', group: 'Month-end', name: 'Month needs approval', description: 'Tells the Operations Manager.', trigger: { key: 'accounts.month.waiting' }, steps: [notify([OPERATIONS], 'Month to close: {{record}}', 'Accounts has finished its list.')] },
    { key: 'flow-month-back', group: 'Month-end', name: 'Month is open again', description: 'Tells Accounts when a month is sent back or opened again.', trigger: { key: 'accounts.month.opened' }, steps: [notify(['person:preparer', 'role:accountant'], 'Open again: {{record}}', '{{actor}} wrote down what has to change.')] },

    { key: 'flow-change-yes', group: 'Scope changes', name: 'Scope change is approved', description: 'Tells the project managers that they can ask the client.', trigger: { key: 'pm.change.approved' }, steps: [notify(['person:projectManagers', 'person:bd'], 'Approved, ask the client: {{record}}', 'Project: {{project}}. Write down what the client says under Scope changes.')] },
    { key: 'flow-change-no', group: 'Scope changes', name: 'Scope change is not approved', description: 'Tells whoever asked for it.', trigger: { key: 'pm.change.rejected' }, steps: [notify(['person:requester'], 'Not approved: {{record}}', 'Project: {{project}}. The reason is under Scope changes.')] },
    { key: 'flow-delivered', group: 'Project delivery', name: 'Ask the client to accept', description: 'Gives the project managers a task when a project is delivered.', trigger: { key: 'pm.project.delivered' }, steps: [task(['person:projectManagers'], 'Ask the client to accept {{record}}', 'Write down the day, the rating and what was learned under Launch.', 3)] },
    { key: 'flow-next-project', group: 'Project delivery', name: 'Review and next project', description: 'Asks the BD who won a client to ask for a review and the next project, once the client has accepted the work.', trigger: { key: 'pm.project.accepted' }, steps: [task(['person:bd'], 'Ask for a review and the next project: {{record}}', 'The client has accepted the work. Ask for a public review, and what they need next.', 3)] },
    { key: 'flow-at-risk', group: 'Projects', name: 'Project is blocked', description: 'Tells the BD and the Operations Manager, so the client hears it from us first.', trigger: { key: 'projects.health_changed' }, conditions: [{ field: 'health', op: 'is', value: 'blocked' }], steps: [notify(['person:bd', OPERATIONS], '{{record}} is blocked', 'Deadline: {{deadline}}. Agree with the project manager who tells the client.')] },
    { key: 'flow-release-back', group: 'Releases', name: 'Release is sent back', description: 'Tells whoever prepared it.', trigger: { key: 'dev.release.returned' }, steps: [notify(['person:preparer'], 'Change the release: {{record}}', 'Project: {{project}}. {{note}}')] },
  ],
};
