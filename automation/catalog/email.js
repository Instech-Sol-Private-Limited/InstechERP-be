// Ready-made emails to clients, candidates and the team. All of them are off until somebody turns them on.
// The wording comes from the company's own email template of the same name, or from the example in utils/mail/starters.js.
const starters = require('../../utils/mail/starters');

const email = (name) => ({ action: 'email_contact', config: { template: `starter:${name}` } });

module.exports = {
  templates: [
    {
      key: 'mail-applied', group: 'Recruitment', name: 'Email: we received your application', description: 'Thanks every new candidate by email as soon as they are added.',
      trigger: { key: 'hr.candidate.added' },
      steps: [email('Application received')],
    },
    {
      key: 'mail-interview', group: 'Recruitment', name: 'Email: interview invitation', description: 'Sends the candidate the date, time and place as soon as an interview is planned.',
      trigger: { key: 'hr.interview.scheduled' },
      steps: [email('Interview invitation')],
    },
    {
      key: 'mail-rejected', group: 'Recruitment', name: 'Email: not moving forward', description: 'A day after a candidate is turned down, so a mistake can still be put right.',
      trigger: { key: 'hr.candidate.stage_changed' },
      conditions: [{ field: 'stage', op: 'is', value: 'rejected' }],
      steps: [{ action: 'wait', config: { amount: 1, unit: 'days' } }, email('Not moving forward')],
    },
    {
      key: 'mail-welcome', group: 'Joining', name: 'Email: welcome to the team', description: 'Welcomes somebody new when their onboarding starts.',
      trigger: { key: 'hr.onboarding.started' },
      steps: [email('Welcome to the team')],
    },
    {
      key: 'mail-reminder', group: 'Invoices', name: 'Email: payment reminder', description: 'The day after an invoice was due, asks Accounts first and then reminds the client. Nothing is sent once it is paid.',
      trigger: { key: 'accounts.invoice.due', config: { when: 'after', days: 1, time: '10:00' } },
      steps: [
        { action: 'approval', config: { to: ['role:accountant'], title: 'Remind {{client}} about {{record}}?', details: 'It was due on {{dueDate}}. A yes emails them the payment reminder.', dueInDays: 1, tellOnNo: [] } },
        email('Payment reminder'),
      ],
    },
    {
      key: 'mail-reminder-2', group: 'Invoices', name: 'Email: second payment reminder', description: 'Ten days after an invoice was due, asks Accounts first and then reminds the client again.',
      trigger: { key: 'accounts.invoice.due', config: { when: 'after', days: 10, time: '10:00' } },
      steps: [
        { action: 'approval', config: { to: ['role:accountant'], title: 'Remind {{client}} again about {{record}}?', details: 'It was due on {{dueDate}}. A yes emails them the second reminder.', dueInDays: 1, tellOnNo: [] } },
        email('Second payment reminder'),
      ],
    },
    {
      key: 'mail-paid', group: 'Invoices', name: 'Email: payment received', description: 'Thanks the client as soon as an invoice is fully paid.',
      trigger: { key: 'accounts.invoice.paid' },
      steps: [email('Payment received')],
    },
    {
      key: 'mail-first-day', group: 'Employees', name: 'Email: before the first day', description: 'Three days before somebody joins, tells them what to expect.',
      trigger: { key: 'people.joining_date', config: { when: 'before', days: 3, time: '10:00' } },
      steps: [email('Before the first day')],
    },
    {
      key: 'mail-last-day', group: 'Leaving', name: 'Email: before the last day', description: 'Three days before somebody leaves, tells them what is still to do.',
      trigger: { key: 'hr.offboarding.last_day', config: { when: 'before', days: 3, time: '10:00' } },
      steps: [email('Before the last day')],
    },
    {
      key: 'mail-feedback', group: 'Project delivery', name: 'Email: ask for feedback', description: 'Three days after the client accepted a project, asks how it went.',
      trigger: { key: 'pm.project.accepted' },
      steps: [{ action: 'wait', config: { amount: 3, unit: 'days' } }, email('Ask for feedback')],
    },
  ].filter((t) => starters.some((s) => t.steps.some((step) => step.config.template === `starter:${s.name}`))),
};
