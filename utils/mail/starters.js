// The email templates that are there from the start. The company changes them on the Templates page; the changed copy
// then takes the place of the one here, and deleting that copy brings this one back.
// What is in [square brackets] is for the writer. Automations can send the ones without any by themselves, and
// look them up by name, so a name here is not changed.
const p = (...lines) => lines.map((l) => (l.startsWith('<') ? l : `<p>${l}</p>`)).join('');
const list = (...items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const bye = '<p>Kind regards,<br>{{me.name}}<br>{{company.name}}</p>';
const email = (group, about) => (key, name, note, subject, ...lines) => ({ key, group, about, name, note, subject, html: p(...lines, bye), branded: true });

const hiring = email('Hiring', 'candidate');
const team = email('Team', 'employee');
const office = email('Office', 'none');
const sales = email('New clients', 'lead');
const client = email('Clients', 'project');
const invoice = email('Invoices', 'invoice');

const STARTERS = [
  hiring('mail-application', 'Application received', 'Right after somebody applied', 'We received your application for {{candidate.position}}',
    'Dear {{candidate.firstName}},', 'Thank you for your interest in the position of {{candidate.position}}. We are reading the applications now and will write to you either way.'),
  hiring('mail-interview', 'Interview invitation', 'The time and place come from the planned interview', 'Interview for {{candidate.position}} at {{company.name}}',
    'Dear {{candidate.firstName}},', 'Thank you for applying for the position of {{candidate.position}}. We would like to invite you to an interview.',
    list('Date: {{candidate.interviewDate}}', 'Time: {{candidate.interviewTime}}', 'Place: {{candidate.interviewPlace}}'), 'Please reply to confirm, or tell us if another time suits you better.'),
  hiring('mail-interview-moved', 'Interview moved', 'After you changed the time in the ERP', 'New time for your interview at {{company.name}}',
    'Dear {{candidate.firstName}},', 'We have to move your interview for {{candidate.position}}, and we are sorry for the change. The new time is:',
    list('Date: {{candidate.interviewDate}}', 'Time: {{candidate.interviewTime}}', 'Place: {{candidate.interviewPlace}}'), 'Please reply to tell us if this works for you.'),
  hiring('mail-test-task', 'Test task', 'A short task before the next interview', 'A short task for {{candidate.position}}',
    'Dear {{candidate.firstName}},', 'The next step for the position of {{candidate.position}} is a short task, which should not take you longer than [two hours]:', list('[what to make]', '[what we look at]'),
    'Please send it by [date]. It is only for your application, and we do not use it for a client. Write to me if something is not clear.'),
  hiring('mail-offer', 'Job offer', 'Attach the offer letter from Documents. The salary belongs in the letter only', 'Your offer from {{company.name}}',
    'Dear {{candidate.firstName}},', 'We enjoyed getting to know you and would like to offer you the position of {{candidate.position}}. The offer letter with all the terms is attached.',
    'Your first day would be {{candidate.joiningDate}}. To accept, please sign the letter and send it back by [date].', 'If you have a question about the offer, just call or write to me.'),
  hiring('mail-first-day', 'Before the first day', 'When the offer is accepted', 'Your first day at {{company.name}}',
    'Dear {{candidate.firstName}},', 'We look forward to seeing you on {{candidate.joiningDate}}. Please bring:', list('Your original CNIC and a copy', 'Your degrees and certificates', 'The experience letter of your last employer, if you have one', 'Two photographs', 'Your bank account details'),
    'Your login for our ERP comes in a separate email. You will meet your team in the morning and get your computer and access that day.'),
  hiring('mail-not-chosen', 'Not moving forward', 'When you continue with somebody else', 'Your application for {{candidate.position}}',
    'Dear {{candidate.firstName}},', 'Thank you for the time you put into your application for {{candidate.position}}. We have decided to continue with other candidates for this position.', 'We wish you all the best, and you are welcome to apply again when another position fits you.'),

  team('mail-welcome', 'Welcome to the team', 'Before or on the first day', 'Welcome to {{company.name}}, {{employee.firstName}}',
    'Dear {{employee.firstName}},', 'Welcome to {{company.name}}. We are happy to have you with us as {{employee.designation}} from {{employee.joined}}.', 'Your manager is {{employee.manager}}, who will show you around on your first day. If you have a question before then, just reply to this email.'),
  team('mail-document', 'Document needed', 'When something is missing in their file', 'A document we need from you',
    'Dear {{employee.firstName}},', 'We still need the following from you:', list('[name of the document]'), 'Please upload it in your portal or send it by [date]. Reply here if something is unclear.'),
  team('mail-policies', 'Please confirm the policies', 'For somebody who has not confirmed them yet', 'Please read and confirm our policies',
    'Dear {{employee.firstName}},', 'Some of our company policies are still waiting for your confirmation. You find them in the ERP, in your portal under Policies.', 'Please read each of them and press the button below the text. If something is not clear or does not seem right, tell me before you confirm.'),
  team('mail-review-talk', 'Invitation to a review', 'Before a performance review', 'Your review on [date]',
    'Dear {{employee.firstName}},', 'I would like to talk through your work with you on [date and time].', 'To prepare, please think about:', list('What went well, and what you are proud of', 'What was difficult, and what would help you', 'What you would like to learn or do next')),
  team('mail-probation-passed', 'Probation passed', 'Attach the confirmation letter from Documents', 'You passed your probation, {{employee.firstName}}',
    'Dear {{employee.firstName}},', 'Congratulations. We are happy with your work and confirm your employment as {{employee.designation}}. Your confirmation letter is attached.', 'Thank you for your first months with us. We look forward to the next ones.'),
  team('mail-anniversary', 'Work anniversary', 'On the day somebody joined', 'Happy work anniversary, {{employee.firstName}}',
    'Dear {{employee.firstName}},', 'You joined us on {{employee.joined}}, and today is your work anniversary. Thank you for everything you have done for {{company.name}} and for your colleagues.', 'We are glad that you are here.'),
  team('mail-last-day', 'Before the last day', 'When somebody is leaving', 'Your last days at {{company.name}}',
    'Dear {{employee.firstName}},', 'Your last working day is {{employee.lastDay}}. Please do the following before then:', list('Write handover notes and go through them with {{employee.manager}}', 'Return your computer, access card and everything else that belongs to the company', 'Tell me your private email and phone number, so we can reach you', 'Come to a short exit interview with HR'),
    'After that day you get your final settlement and your experience letter. Thank you for your work, and all the best for what comes next.'),

  office('mail-holiday', 'Public holiday', 'To the whole team', 'The office is closed on [date]',
    'Dear all,', 'The office is closed on [date] for [holiday]. We are back on [date].', 'If you have a client delivery in these days, talk to your project manager today, so nobody is left waiting.'),
  office('mail-notice', 'Notice to the team', 'Something that changes for everybody', '[What changes] from [date]',
    'Dear all,', 'From [date], [what changes].', '[Why, in one or two sentences.]', 'If you have a question, please ask me.'),
  office('mail-meeting', 'Meeting invitation', 'For colleagues, suppliers or partners', 'Meeting about [subject] on [date]',
    'Hello [name],', 'I would like to meet about [subject].', list('When: [date and time]', 'Where: [place or link]', 'How long: [30 minutes]'), 'We will talk about [points]. Please tell me if the time does not suit you.'),
  office('mail-quote', 'Ask a supplier for a price', 'Before the company buys something', 'Price for [what you need]',
    'Hello [name],', 'We would like to buy the following. Could you send us your best price?', list('[item and quantity]'), 'Please write down the price with tax, when you can deliver, the warranty and how you would like to be paid. We decide on [date].'),
  office('mail-paid-supplier', 'Payment sent to a supplier', 'After a bill was paid', 'We have paid your invoice [number]',
    'Hello [name],', 'We paid your invoice [number] on [date] by [bank transfer]. Please write to me if it has not arrived within three working days.'),

  sales('mail-first-answer', 'First answer to a client', 'For clients who wrote to us directly. On Upwork and Fiverr, write on the platform', 'About {{lead.title}}',
    'Hi {{lead.clientFirstName}},', 'Thank you for writing to us about {{lead.title}}. This is the kind of work we do every day, and I would like to understand it a little better first:', list('[question about the goal]', '[question about what exists already]', '[question about the date]'),
    'Would a short call help? I am free on [two times].'),
  sales('mail-client-meeting', 'Meeting with a client', 'Once you agreed on a time', 'Our call about {{lead.title}}',
    'Hi {{lead.clientFirstName}},', 'I look forward to our call about {{lead.title}} on {{lead.meeting}}.', list('Time: [time and time zone]', 'Link: [link]'), 'It helps if you have examples or files at hand that you like. If something comes up, just reply and we find another time.'),
  sales('mail-after-meeting', 'After the meeting', 'The same day, so nothing gets lost', 'What we talked about: {{lead.title}}',
    'Hi {{lead.clientFirstName}},', 'Thank you for your time today. This is what I took from our call:', list('What you need: [goal]', 'What matters most to you: [point]', 'When: [date]'), 'I will send you a proposal by [date]. Please tell me if I got something wrong.'),
  sales('mail-proposal', 'Proposal', 'Attach the proposal from Documents', 'Our proposal for {{lead.title}}',
    'Hi {{lead.clientFirstName}},', 'Attached is our proposal for {{lead.title}}, with what is included, the timeline and the price.', 'In short: [one sentence on what the client gets].', 'I am happy to go through it with you in a call. To start, a yes by email is enough.'),
  sales('mail-follow-up', 'Follow-up', 'When a client has not answered', 'Did you have a chance to look at it?',
    'Hi {{lead.clientFirstName}},', 'I wanted to ask if you have seen my last message about {{lead.title}}. If something is open or does not fit, tell me and we will look for a way.', 'If the timing is wrong, that is fine too. Just let me know when I should come back to you.'),
  sales('mail-last-follow-up', 'Last follow-up', 'After two without an answer', 'Should I close this for now?',
    'Hi {{lead.clientFirstName}},', 'I have not heard from you about {{lead.title}}, so I will not write again for now. You are welcome to come back to me at any time, and we can continue where we stopped.', 'I wish you success with it.'),

  client('mail-kickoff', 'Project kickoff', 'At the start', '{{project.name}}: getting started',
    'Hi {{project.clientFirstName}},', 'Thank you for choosing {{company.name}}. We are ready to start on {{project.name}}.', 'To begin, we need from you:', list('[access or files]', '[who approves the designs]'), 'The date we are working towards is {{project.deadline}}. You will hear from me with regular updates.'),
  client('mail-progress', 'Progress update', 'Every week', '{{project.name}}: update of {{today}}',
    'Hi {{project.clientFirstName}},', 'Here is where {{project.name}} stands today. The project is {{project.progress}} complete.', '<b>Done since the last update</b>', list('[what was finished]'), '<b>Next</b>', list('[what comes next]'), '<b>What we need from you</b>', list('[question or approval]')),
  client('mail-milestone', 'Ready for your review', 'When a milestone is finished', '{{project.name}}: [milestone] is ready for you',
    'Hi {{project.clientFirstName}},', '[Milestone] of {{project.name}} is ready. You can look at it here: [link].', 'Please try it and send me your comments in one list by [date]. If everything is fine, a short yes is enough and we go on with the next step.'),
  client('mail-waiting', 'We are waiting for you', 'When the work cannot go on', '{{project.name}}: we need something from you',
    'Hi {{project.clientFirstName}},', 'To go on with {{project.name}}, we still need:', list('[access, file or decision]'), 'Our date is {{project.deadline}}. If we have this by [date], we can keep to it. Later than that, the date moves by the same time.'),
  client('mail-delay', 'The date moves', 'Tell the client before they ask', '{{project.name}}: a new date',
    'Hi {{project.clientFirstName}},', 'I want to tell you early that {{project.name}} needs more time. The reason is [what happened].', 'The new date is [date]. Until then you get [what is ready earlier].', 'We have [what you do so that it does not happen again]. I am sorry for this, and happy to talk about it in a call.'),
  client('mail-extra-work', 'Extra work', 'For something that was not agreed', '{{project.name}}: about your new wish',
    'Hi {{project.clientFirstName}},', 'Thank you for your idea about [feature]. It is not part of what we agreed for {{project.name}}, so I want to check with you first:', list('What we would do: [description]', 'Price: [price]', 'Extra time: [days]'), 'We can add it now, or do it after the launch. Which do you prefer?'),
  client('mail-delivered', 'Project delivered', 'At the end', '{{project.name}} is finished',
    'Hi {{project.clientFirstName}},', '{{project.name}} is finished and handed over. You find everything here:', list('[link to the live project]', '[code, files and manual]'), 'Please change the passwords that you gave us. If you find an error in our work in the next [30] days, write to me and we repair it free of charge.', 'Thank you for working with us.'),
  client('mail-feedback', 'Ask for feedback', 'A week or two after delivery', 'How is {{project.name}} doing?',
    'Hi {{project.clientFirstName}},', '{{project.name}} has been in use for a little while now. How is it going?', 'I would be glad to hear what you liked and what we could do better. If you were happy with us and know somebody who needs similar work, we would be grateful if you mentioned us.'),

  invoice('mail-invoice', 'New invoice', 'Attach the invoice', 'Invoice {{invoice.number}} from {{company.name}}',
    'Dear {{invoice.client}},', 'Attached is invoice {{invoice.number}} for {{invoice.project}}. The total is {{invoice.total}}, due on {{invoice.due}}.', 'Please let me know if you have any questions.'),
  invoice('mail-reminder', 'Payment reminder', 'A few days after the due date', 'Reminder: invoice {{invoice.number}}',
    'Dear {{invoice.client}},', 'This is a friendly reminder that {{invoice.left}} is still open on invoice {{invoice.number}}, which was due on {{invoice.due}}.', 'If you have already paid, thank you, and please ignore this email. Otherwise, could you tell me when we can expect the payment?'),
  invoice('mail-second-reminder', 'Second payment reminder', 'About two weeks after the due date', 'Invoice {{invoice.number}} is still open',
    'Dear {{invoice.client}},', 'We wrote to you about invoice {{invoice.number}}, and {{invoice.left}} is still open. It was due on {{invoice.due}}.', 'Please pay it in the next 7 days, or tell me what is holding it up. If something about the invoice or the work is not right, I would like to solve it with you.'),
  invoice('mail-last-reminder', 'Last payment reminder', 'Talk to the Operations Manager before you send it', 'Last reminder: invoice {{invoice.number}}',
    'Dear {{invoice.client}},', 'Despite our reminders, {{invoice.left}} is still open on invoice {{invoice.number}}, due on {{invoice.due}}.', 'Please pay it by [date]. If the payment has not arrived by then, we have to pause the work on {{invoice.project}}.', 'If you cannot pay everything at once, write to me today and we will agree on parts.'),
  invoice('mail-payment-received', 'Payment received', 'A thank you. Attach the receipt when the client wants one', 'Thank you for your payment of invoice {{invoice.number}}',
    'Dear {{invoice.client}},', 'We have received your payment for invoice {{invoice.number}}. Thank you.', 'It was a pleasure to work with you on {{invoice.project}}.'),
];

module.exports = STARTERS;
