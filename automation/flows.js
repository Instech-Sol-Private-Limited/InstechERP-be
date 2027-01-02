// The messages between departments that are on from the start. Each is an ordinary automation, made from a template,
// that the Super Admin or the Operations Manager can switch off or change.
const Automation = require('../models/Automation');
const User = require('../models/User');
const catalog = require('./catalog');
const { settledDay } = require('./engine');

const GROUPS = [
  ['Approvals', 'Whoever has to answer knows it, and nothing stays unanswered', [
    ['approver', 'Everybody', 'The next approver'], ['flow-late-approval', 'Everybody', 'Approver and Operations'], ['leave-answer', 'Approvers', 'The employee'], ['flow-leave-no', 'Approvers', 'The employee'],
    ['flow-money-yes', 'Approvers', 'Accounts'], ['flow-money-no', 'Approvers', 'Whoever asked'], ['flow-late-report', 'Managers', 'Super Admin'],
  ]],
  ['HR, managers and Accounts', 'Joining, leaving, leave and salaries', [
    ['flow-position-asked', 'Managers', 'HR'], ['flow-position-passed', 'HR', 'Operations'], ['flow-position-open', 'Operations', 'Manager and HR'], ['flow-position-no', 'HR and Operations', 'Manager'], ['hr-interview', 'HR', 'Interviewers'],
    ['flow-offer', 'HR', 'Operations'], ['flow-offer-yes', 'Operations', 'HR'], ['flow-offer-no', 'Operations', 'HR'], ['flow-login', 'HR', 'Operations and Super Admin'], ['flow-login-yes', 'Operations', 'HR'], ['flow-login-no', 'Operations', 'HR'],
    ['flow-joining', 'HR', 'Manager and Accounts'], ['hr-step', 'HR', 'Whoever has the step'], ['hr-probation', 'HR', 'Manager'], ['flow-leaving', 'HR', 'Manager, Accounts, Operations'],
    ['flow-leave-tasks', 'HR', 'Project managers'], ['flow-policy', 'HR', 'Operations'], ['flow-policy-back', 'Operations', 'HR'], ['hr-policy', 'HR', 'Everybody'], ['flow-salary-attendance', 'Accounts', 'HR'], ['payroll-reminder', 'The calendar', 'Accounts'],
  ]],
  ['Accounts and Operations', 'What needs the last yes, and what can be paid after it', [
    ['flow-sheet-sent', 'Accounts', 'Operations'], ['flow-sheet-back', 'Operations', 'Accounts'], ['flow-sheet-yes', 'Operations', 'Accounts'], ['accounts-approve', 'Accounts', 'Operations'], ['flow-bill-yes', 'Operations', 'Accounts'], ['flow-bill-no', 'Operations', 'Accounts'],
    ['flow-loan', 'Accounts', 'Operations'], ['flow-loan-yes', 'Operations', 'Accounts'], ['flow-loan-no', 'Operations', 'Accounts'],
    ['flow-borrowed', 'Accounts', 'Operations'], ['flow-borrowed-yes', 'Operations', 'Accounts'], ['flow-borrowed-no', 'Operations', 'Accounts'], ['accounts-borrowed', 'The calendar', 'Accounts'],
    ['flow-settlement', 'Accounts', 'Operations'], ['flow-settlement-yes', 'Operations', 'Accounts'], ['flow-settlement-no', 'Operations', 'Accounts'], ['flow-settled', 'Accounts', 'HR'], ['flow-month', 'Accounts', 'Operations'], ['flow-month-back', 'Operations', 'Accounts'],
    ['accounts-invoice', 'The calendar', 'Accounts'], ['accounts-bill', 'The calendar', 'Accounts'], ['accounts-tax', 'The calendar', 'Accounts'],
  ]],
  ['BD, project managers and clients', 'From a won client to the next project', [
    ['bd-follow-up', 'The calendar', 'BD'], ['bd-payment-soon', 'Projects', 'BD'], ['pm-change', 'Project managers', 'Operations'], ['flow-change-yes', 'Operations', 'Project managers and BD'], ['flow-change-no', 'Operations', 'Project managers'],
    ['flow-at-risk', 'Project managers', 'BD and Operations'], ['flow-delivered', 'Projects', 'Project managers'], ['flow-next-project', 'Project managers', 'BD'],
    ['support-urgent', 'BD or project managers', 'Project managers'], ['support-assigned', 'BD or project managers', 'Whoever gets the ticket'], ['support-answer-late', 'The ERP', 'Whoever has the ticket and project managers'], ['support-solve-late', 'The ERP', 'Whoever has the ticket and project managers'],
    ['support-hours', 'The ERP', 'Project managers and BD'], ['support-ends', 'The calendar', 'BD'],
  ]],
  ['Project managers and developers', 'Tasks, checks, bugs and releases', [
    ['pm-assigned', 'Project managers', 'Developer'], ['pm-due', 'The calendar', 'Developer'], ['pm-blocked', 'Developer', 'Project managers'], ['pm-check', 'Developer', 'Project managers'], ['pm-returned', 'Project managers', 'Developer'],
    ['dev-review', 'Developer', 'Reviewer'], ['dev-changes', 'Reviewer', 'Developer'], ['dev-approved', 'Reviewer', 'Developer'], ['dev-critical', 'Developer', 'Project managers and Operations'],
    ['dev-release', 'Developer', 'Project managers'], ['dev-go', 'Project managers', 'Developer'], ['flow-release-back', 'Project managers', 'Developer'], ['dev-problem', 'Developer', 'Project managers and Operations'],
  ]],
  ['What the ERP notices', 'What should have happened and did not, and days nobody should miss', [
    ['day-summary', 'The ERP', 'Everybody'], ['overdue', 'The ERP', 'Whoever has the to-do'],
    ['see-absent', 'Attendance', 'Employee, manager and HR'], ['see-checkout', 'Attendance', 'The employee'], ['see-late', 'Attendance', 'Employee and manager'], ['see-hours', 'Attendance', 'Developer'], ['see-away', 'The calendar', 'Manager'],
    ['see-birthday', 'The calendar', 'The employee'], ['anniversary', 'The calendar', 'Employee and manager'], ['see-details', 'The ERP', 'New employee'], ['see-policy', 'The ERP', 'Who has not confirmed'], ['see-policy-late', 'The ERP', 'Employee and manager'],
    ['see-candidate', 'The ERP', 'HR'], ['see-probation', 'The ERP', 'HR'], ['see-last-day', 'The calendar', 'HR and manager'],
    ['see-project', 'The ERP', 'Project managers'], ['see-client', 'The ERP', 'Project managers'], ['see-handover', 'The ERP', 'Project managers and Operations'], ['see-sprint', 'The calendar', 'Project managers'], ['deadline', 'The calendar', 'Project managers'], ['pm-milestone', 'The calendar', 'Project managers'], ['see-late-project', 'The ERP', 'Project managers and Operations'], ['see-review', 'The ERP', 'Reviewer'],
    ['bd-won', 'BD', 'BD and project managers'], ['see-lead', 'The ERP', 'BD'], ['see-payment', 'The ERP', 'Accounts'], ['see-draft', 'The ERP', 'Accounts'], ['see-repeated-invoice', 'The ERP', 'Accounts'], ['see-repeated-bill', 'The ERP', 'Accounts'], ['see-late-bill', 'The ERP', 'Accounts and Operations'], ['see-double-bill', 'The ERP', 'Accounts'], ['accounts-statement', 'The calendar', 'Accounts'], ['accounts-close', 'The calendar', 'Accounts'],
  ]],
  ['Training and surveys', 'What people learn, and what they think of the company', [
    ['grow-given', 'HR and managers', 'The employee'], ['grow-soon', 'The calendar', 'The employee'], ['grow-late', 'The ERP', 'Employee and manager'], ['grow-certificate', 'The calendar', 'Employee, manager and HR'],
    ['grow-survey', 'HR', 'Everybody who is asked'], ['grow-survey-last', 'The calendar', 'Who has not answered'], ['grow-survey-closed', 'The ERP', 'HR'],
  ]],
  ['Operations', 'Buying, equipment, subscriptions and help for everybody', [
    ['ops-help', 'The ERP', 'Operations'], ['ops-buy', 'The ERP', 'Operations'], ['ops-late', 'The ERP', 'Operations'], ['ops-renew', 'The calendar', 'Operations and whoever looks after it'],
    ['ops-access', 'The ERP', 'Operations'], ['ops-warranty', 'The calendar', 'Operations'], ['ops-service', 'The calendar', 'Operations'],
  ]],
];
const FLOWS = GROUPS.flatMap(([group, , rows]) => rows.map(([key, from, to]) => ({ key, group, from, to, template: catalog.templates.find((t) => t.key === key) })));
const lost = FLOWS.find((f) => !f.template);
if (lost) throw new Error(`The flow "${lost.key}" has no template`);

// Adds the flows a company does not have yet. One whose job an automation of their own already does starts switched off,
// so nobody gets the same message twice.
async function installFlows(owner) {
  const have = await Automation.find({ owner }).select('flow enabled trigger.key').lean();
  const missing = FLOWS.filter((f) => !have.some((a) => a.flow === f.key));
  const own = new Set(have.filter((a) => a.enabled && !a.flow).map((a) => a.trigger.key));
  for (const { key, template: t } of missing) {
    const config = { ...t.trigger.config };
    try {
      await Automation.create({ owner, flow: key, name: t.name, enabled: !(own.has(t.trigger.key) && t.trigger.key !== 'schedule'), trigger: { key: t.trigger.key, config }, conditions: t.conditions || [], steps: t.steps, lastDay: settledDay(config) });
    } catch (err) {
      if (err.code !== 11000) throw err; // somebody else just added it
    }
  }
}

async function installAll() {
  await Automation.init(); // the rule that a company has each flow once
  for (const owner of await User.find({ role: 'superadmin' }).distinct('_id')) await installFlows(owner);
}

module.exports = { FLOWS, GROUPS, installAll, installFlows };
