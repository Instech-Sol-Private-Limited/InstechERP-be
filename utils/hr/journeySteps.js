// The steps HR starts with for people who join and leave. They can be changed on the page.
const KINDS = ['onboarding', 'offboarding'];
// `manager` is the person's own manager and `employee` is the person themselves.
const ASSIGNEES = ['hr', 'manager', 'accounts', 'operations', 'employee'];

const step = (day, assignee, title) => ({ day, assignee, title });

// These are ticked by themselves when Accounts does them on the Final settlements page.
const SETTLEMENT_STEPS = {
  prepare: 'Prepare the final settlement: salary, unused leave, gratuity or provident fund, and deductions',
  approve: 'Approve the final settlement',
  pay: 'Pay the final settlement',
};

// These are ticked by themselves once the ERP sees that they are done (utils/hr/selfTicking.js).
const SEEN_STEPS = {
  email: 'Create the company email',
  setUp: 'Set their shift, manager and probation end date',
  payroll: 'Add them to payroll',
  policies: 'Read and confirm the company policies',
  property: 'Return the laptop, access card and other company property',
};

const DEFAULT_STEPS = {
  // Days from the joining date.
  onboarding: [
    step(-7, 'hr', 'Send the appointment letter and get it signed'),
    step(-7, 'hr', 'Collect CNIC, photos, education and experience documents, and bank details'),
    step(-5, 'hr', 'Send a welcome email with the start time, place, dress code and who to ask for'),
    step(-3, 'hr', 'Prepare the laptop, desk and access card, and write them down under Company property'),
    step(-3, 'manager', 'Prepare a 30, 60 and 90 day plan with clear goals'),
    step(-2, 'manager', 'Tell the team who is joining, and choose a buddy'),
    step(-1, 'hr', SEEN_STEPS.email),
    step(-1, 'hr', 'Hand over the ERP sign-in details'),
    step(-1, 'manager', 'Ask for access to code, project tools and chat, only what the job needs'),
    step(0, 'hr', 'Welcome them, show the office and add them to the attendance device'),
    step(0, 'hr', SEEN_STEPS.setUp),
    step(0, 'manager', 'Introduce the team and go through the first week'),
    step(0, 'employee', 'Sign in, turn on two-step sign-in and check your details'),
    step(1, 'accounts', SEEN_STEPS.payroll),
    step(3, 'employee', SEEN_STEPS.policies),
    step(5, 'manager', 'Give a first small task and review it together'),
    step(7, 'manager', 'First week check-in'),
    step(30, 'manager', '30 day check-in: goals, feedback, help needed'),
    step(30, 'hr', 'Ask how onboarding went and what to improve'),
    step(60, 'manager', '60 day check-in'),
    step(80, 'manager', 'Recommend confirming, extending or ending probation'),
    step(90, 'hr', 'Record the probation decision and give it in writing'),
  ],
  // Days from the last working day.
  offboarding: [
    step(-30, 'hr', 'Accept the resignation or give the notice in writing, and confirm the last working day'),
    step(-25, 'manager', 'Agree a handover plan: tasks, clients, documents and who takes over'),
    step(-25, 'manager', 'Tell the team and any clients who need to know'),
    step(-20, 'manager', 'Decide whether to replace them, and request a hire if so'),
    step(-10, 'employee', 'Write handover notes and move files to company storage'),
    step(-7, 'accounts', 'Check loans, advances, expense claims and unused leave'),
    step(-5, 'hr', 'Hold the exit interview'),
    step(-3, 'manager', 'Go through the handover and confirm it is complete'),
    step(-1, 'manager', 'Move ownership of repositories, servers, domains and client accounts'),
    step(0, 'employee', SEEN_STEPS.property),
    step(0, 'hr', 'Close email, chat, code, cloud and VPN access, and change shared passwords'),
    step(0, 'hr', 'Remove them from the attendance device'),
    step(0, 'hr', 'Get the clearance form signed by every department'),
    step(7, 'accounts', SETTLEMENT_STEPS.prepare),
    step(10, 'operations', SETTLEMENT_STEPS.approve),
    step(14, 'accounts', SETTLEMENT_STEPS.pay),
    step(14, 'hr', 'Give the experience letter'),
  ],
};

module.exports = { KINDS, ASSIGNEES, DEFAULT_STEPS, SEEN_STEPS, SETTLEMENT_STEPS };
