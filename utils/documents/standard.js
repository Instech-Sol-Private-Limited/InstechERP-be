// Templates that are there from the start. The company changes them in the editor; the changed copy then takes the place
// of the one here, and deleting that copy brings this one back. What is in [square brackets] is for the writer to fill in.
// Contracts are starting points: a lawyer should read them once before the company uses them.
const { block, doc, h, ol, p, table, ul } = require('./content');

const HEAD = [p('{{today}}'), p('Reference: {{document.number}}')];
const signed = (left, right) => table([[[left, '', '', '______________________', 'Name:', 'Date:'], [right, '', '', '______________________', 'Name:', 'Date:']]], { head: false, plain: true, widths: [320, 320] });
const fromUs = [p('Sincerely,'), p(''), p('______________________\n{{me.name}}\n{{me.designation}}\n{{company.name}}')];
const facts = (rows) => table(rows.map(([a, b]) => [`**${a}**`, b]), { head: false, widths: [200, 440] });

const standard = (key, area, about, name, note, content, more = {}) => ({ key, area, about, name, note, letterhead: 'default', pay: false, content, ...more });

module.exports = [
  // ── HR ────────────────────────────────────────────────────────────────────
  standard('offer-letter', 'hr', 'candidate', 'Offer letter', 'For a candidate whose offer is approved', doc(
    ...HEAD, p('{{candidate.name}}\n{{candidate.email}}'),
    h(2, 'Offer of employment: {{candidate.position}}'),
    p('Dear {{candidate.firstName}},'),
    p('Thank you for the time you spent with us. We are pleased to offer you the position of **{{candidate.position}}** at {{company.name}}, on these terms:'),
    facts([['Position', '{{candidate.position}}'], ['Department', '{{candidate.department}}'], ['Kind of employment', '{{candidate.type}}'], ['Joining date', '{{candidate.joiningDate}}'], ['Probation', '{{candidate.probation}}'], ['Monthly gross salary', '{{candidate.salary}}'], ['Place of work', '{{candidate.location}}'], ['Working hours', '[days and hours]']]),
    p('The salary is subject to the tax deductions that the law requires. Your employment contract follows when you accept this offer.'),
    p('On your first day, please bring your original CNIC, two photographs, your degrees, and the experience letter of your last employer.'),
    p('To accept, sign this letter and return it by [date]. After that day the offer is no longer valid.'),
    p('We look forward to working with you.'), signed('For {{company.name}}', 'Accepted by {{candidate.name}}'),
  ), { pay: true }),
  standard('employment-contract', 'hr', 'employee', 'Employment contract', 'Have a lawyer read it once before first use', doc(
    h(1, 'Employment contract', 'center'), p('Reference: {{document.number}}', 'center'),
    p('This contract is made on {{today}} between **{{company.name}}**, {{company.address}} (the "Company"), and **{{employee.name}}**, CNIC {{employee.cnic}}, living at {{employee.address}} (the "Employee").'),
    h(3, '1. Position'), p('The Employee works as {{employee.designation}} in the {{employee.department}} department and reports to {{employee.manager}}. The kind of employment is {{employee.type}}. The Company may give other reasonable work that fits the Employee\'s skills.'),
    h(3, '2. Start and probation'), p('Employment starts on {{employee.joined}}. Probation lasts [three] months. At the end the Company confirms the employment in writing, extends probation once, or ends it.'),
    h(3, '3. Place and hours of work'), p('The place of work is {{employee.workLocation}}. Working hours are [hours] on [days], with a break of [length]. Overtime needs approval before it starts.'),
    h(3, '4. Salary'), p('The gross salary is **{{employee.salary}}** a month, paid by the [day] of the next month to the Employee\'s bank account. Income tax and other deductions required by law are taken off.'),
    h(3, '5. Leave'), p('The Employee has [number] days of annual leave, [number] days of casual leave and [number] days of sick leave a year, besides public holidays. Leave is requested in the Company\'s ERP and must be approved first.'),
    h(3, '6. Confidentiality'), p('The Employee keeps all information about the Company, its clients, their projects, source code, logins and prices private, during employment and after it ends. This information is used for work only.'),
    h(3, '7. Ownership of work'), p('Everything the Employee makes for the Company or its clients, including code, designs, texts and documents, belongs to the Company or to the client. The Employee signs whatever is needed to confirm this.'),
    h(3, '8. Other work and clients'), p('The Employee does no paid work for others without written permission. During employment and for [number] months after it, the Employee does not approach the Company\'s clients for own work.'),
    h(3, '9. Company equipment'), p('Equipment stays the property of the Company. The Employee takes good care of it, uses it for work, and returns it on the last working day.'),
    h(3, '10. Notice'), p('During probation either side can end this contract with [number] days of notice. After confirmation the notice is [30] days in writing, or pay in place of notice. The Company can end the contract without notice for serious misconduct, after hearing the Employee.'),
    h(3, '11. Law'), p('The labour laws of Pakistan and of [province] apply. If part of this contract is not valid, the rest stays in force. Changes are made in writing and signed by both sides.'),
    signed('For {{company.name}}', '{{employee.name}}'),
  ), { pay: true }),
  standard('experience-letter', 'hr', 'employee', 'Experience letter', 'For somebody who is leaving or has left', doc(
    ...HEAD, h(2, 'To whom it may concern', 'center'),
    p('This is to certify that **{{employee.name}}**, CNIC {{employee.cnic}}, worked at {{company.name}} as **{{employee.designation}}** in the {{employee.department}} department from {{employee.joined}} to {{employee.lastDay}}.'),
    p('During this time {{employee.firstName}} was responsible for [main duties, such as building and maintaining web applications for our clients].'),
    p('We found {{employee.firstName}} to be professional, reliable and good to work with. All duties were handed over properly and nothing is outstanding.'),
    p('We thank {{employee.firstName}} for the work done and wish them success in the future. To verify this letter, write to {{company.email}} or call {{company.phone}}.'), ...fromUs,
  )),
  standard('employment-letter', 'hr', 'employee', 'Employment letter', 'Proof that somebody works here, without the salary', doc(
    ...HEAD, h(2, 'To whom it may concern', 'center'),
    p('This is to confirm that **{{employee.name}}**, CNIC {{employee.cnic}}, has been employed at {{company.name}} since {{employee.joined}} and currently works as **{{employee.designation}}** in the {{employee.department}} department.'),
    p('This letter is issued at the request of {{employee.firstName}} for [purpose, such as a visa or bank application]. It creates no obligation for {{company.name}}.'),
    p('To verify this letter, write to {{company.email}} or call {{company.phone}}.'), ...fromUs,
  )),
  standard('confirmation-letter', 'hr', 'employee', 'Confirmation after probation', 'When probation ended well', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, 'Confirmation of your employment'),
    p('Dear {{employee.firstName}},'), p('You joined us on {{employee.joined}}. We are happy with your work and confirm your employment as **{{employee.designation}}** from [date].'),
    p('All other terms of your contract stay the same. From now on the notice period after confirmation applies.'), p('Congratulations, and thank you for your work so far.'), ...fromUs,
  )),
  standard('salary-change', 'hr', 'employee', 'Salary increase letter', 'After a review or promotion', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, 'Your new salary'),
    p('Dear {{employee.firstName}},'), p('Thank you for your work this year. Your gross salary changes from {{employee.salary}} to **PKR [new salary]** a month from [date].'),
    p('Your other terms stay the same. Please keep this information private.'), ...fromUs,
  ), { pay: true }),
  standard('warning-letter', 'hr', 'employee', 'Warning letter', 'A written warning, after talking to the person', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, '[First] written warning'),
    p('Dear {{employee.firstName}},'), p('On [date] we spoke with you about the following:'), ul('[What happened, with dates]', '[Which rule or agreement it breaks]'),
    p('You told us: [what the employee said].'), p('We expect that from now on you [what must change], and we will look at this again on [date]. If it does not improve, further steps can follow, up to the end of employment.'),
    p('You can answer this letter in writing within [7] days. Your answer is kept with it.'), signed('For {{company.name}}', 'Received by {{employee.name}}'),
  )),
  standard('equipment-form', 'hr', 'employee', 'Equipment form', 'Signed when somebody receives a laptop or other equipment', doc(
    h(1, 'Equipment form'), facts([['Employee', '{{employee.name}}'], ['Designation', '{{employee.designation}}'], ['Department', '{{employee.department}}'], ['Date', '{{today}}'], ['Reference', '{{document.number}}']]),
    h(3, 'What was given'), block('employee.equipment'), p('Accessories and existing damage: [charger, bag, scratches or none]'),
    h(3, 'What the employee agrees to'),
    ol('The equipment belongs to {{company.name}} and is not sold, lent or given to anybody else.', 'It is used for work. Only approved software is installed, and the screen is locked when nobody is there.', 'Repairs are arranged by the company only.', 'Loss, theft or damage is reported on the same day. Normal wear is nobody\'s fault; damage through carelessness can be charged as company policy and the law allow.', 'Everything is returned on the last working day, or earlier when the company asks, with its data and accessories.'),
    signed('Given by, for {{company.name}}', 'Received by {{employee.name}}'),
  )),
  standard('equipment-return', 'hr', 'employee', 'Equipment return form', 'Signed when equipment comes back', doc(
    h(1, 'Equipment return form'), facts([['Employee', '{{employee.name}}'], ['Designation', '{{employee.designation}}'], ['Last working day', '{{employee.lastDay}}'], ['Reference', '{{document.number}}']]),
    h(3, 'Equipment'), block('employee.equipment'), h(3, 'Checked on return'),
    table([['Check', 'Yes or no', 'Remarks'], ['Everything above was returned', '', ''], ['It works and has no new damage', '', ''], ['Accessories are complete', '', ''], ['Accounts and passwords were handed over', '', ''], ['Company data was removed from own devices', '', '']], { widths: [320, 100, 220] }),
    signed('Returned by {{employee.name}}', 'Checked by, for {{company.name}}'),
  )),
  standard('employee-nda', 'hr', 'employee', 'Confidentiality agreement', 'For an employee, intern or freelancer', doc(
    h(1, 'Confidentiality agreement', 'center'), p('Made on {{today}} between **{{company.name}}** (the "Company") and **{{employee.name}}**, CNIC {{employee.cnic}}.'),
    h(3, '1. What is confidential'), p('Everything that is not public about the Company, its clients and their projects: source code, designs, logins, prices, contracts, salaries and personal details of people.'),
    h(3, '2. What is agreed'), ul('It is used for work at the Company only.', 'It is not copied, shown or given to others, and not entered in outside tools without permission.', 'It is stored on company systems, not on private devices or accounts.', 'It is returned and deleted when the work ends.'),
    h(3, '3. How long'), p('This agreement starts today and continues for [number] years after the work ends. Personal details and logins stay confidential for good.'),
    h(3, '4. If it is broken'), p('The Company can claim the damage and take the steps the law allows. The law of Pakistan applies.'), signed('For {{company.name}}', '{{employee.name}}'),
  )),

  // ── Accounts ──────────────────────────────────────────────────────────────
  standard('invoice-classic', 'accounts', 'invoice', 'Invoice', 'An invoice from the ERP on your letterhead', doc(
    h(1, 'Invoice'),
    table([[['**For**', '{{invoice.client}}', '{{invoice.clientAddress}}', '{{invoice.clientEmail}}'], ['**Invoice number:** {{invoice.number}}', '**Date:** {{invoice.issued}}', '**Due:** {{invoice.due}}', '**Project:** {{invoice.project}}']]], { head: false, plain: true, widths: [340, 300] }),
    p(''), block('invoice.lines'), h(3, 'How to pay'), p('{{invoice.payTo}}'), p('Please write {{invoice.number}} with your payment. Thank you for your business.'),
  )),
  standard('invoice-letter', 'accounts', 'invoice', 'Invoice with a letter', 'For clients who want a cover letter with the invoice', doc(
    p('{{invoice.issued}}'), p('{{invoice.client}}\n{{invoice.clientAddress}}'), h(2, 'Invoice {{invoice.number}} for {{invoice.project}}'),
    p('Dear {{invoice.client}},'), p('Please find below the invoice for our work on {{invoice.project}}. The total is **{{invoice.total}}**, due on **{{invoice.due}}**.'),
    block('invoice.lines'), h(3, 'How to pay'), p('{{invoice.payTo}}'), p('If something is not clear, write to {{company.email}} and we will help.'), p('Kind regards,\n{{me.name}}\n{{company.name}}'),
  )),
  standard('payment-receipt', 'accounts', 'invoice', 'Payment receipt', 'When a client asks for proof of payment', doc(
    h(1, 'Payment receipt'), p('Receipt number: {{document.number}}\nDate: {{today}}'), p('We received the following from **{{invoice.client}}**:'),
    facts([['For invoice', '{{invoice.number}}'], ['Project', '{{invoice.project}}'], ['Invoice total', '{{invoice.total}}'], ['Received', '{{invoice.paid}}'], ['Received on', '{{invoice.paidOn}}'], ['Paid through', '{{invoice.paidThrough}}'], ['Still to pay', '{{invoice.left}}']]), p('Thank you for your payment.'), ...fromUs,
  )),
  standard('payment-reminder', 'accounts', 'invoice', 'Payment reminder', 'For an invoice that is late', doc(
    ...HEAD, p('{{invoice.client}}\n{{invoice.clientAddress}}'), h(2, 'Reminder: invoice {{invoice.number}}'),
    p('Dear {{invoice.client}},'), p('According to our records, **{{invoice.left}}** is still open on invoice {{invoice.number}} of {{invoice.issued}}, which was due on {{invoice.due}}.'),
    p('Please pay it by [date]. If you have already done so, thank you, and you can ignore this letter.'), h(3, 'How to pay'), p('{{invoice.payTo}}'), ...fromUs,
  )),
  standard('salary-certificate', 'accounts', 'employee', 'Salary certificate', 'For a bank, a visa or a rental', doc(
    ...HEAD, h(2, 'Salary certificate', 'center'), p('To whom it may concern,'),
    p('This is to certify that **{{employee.name}}**, CNIC {{employee.cnic}}, has worked at {{company.name}} as {{employee.designation}} since {{employee.joined}}.'),
    facts([['Gross salary a month', '{{employee.salary}}'], ['Gross salary a year', '{{employee.yearlySalary}}']]),
    p('This certificate is issued at the request of {{employee.firstName}} for [purpose]. It creates no obligation for {{company.name}}.'), ...fromUs,
  ), { pay: true }),

  // ── BD ────────────────────────────────────────────────────────────────────
  standard('project-proposal', 'bd', 'lead', 'Project proposal', 'A full proposal for a client who answered', doc(
    h(1, 'Proposal: {{lead.title}}'), p('Prepared for **{{lead.client}}** by {{me.name}}, {{company.name}}\n{{today}}, reference {{document.number}}'),
    h(2, 'What you need'), p('[Describe the goal and the problem in the client\'s own words, in two or three sentences.]'),
    h(2, 'What we suggest'), p('[Say what you will build and why it solves the problem.]'),
    h(2, 'What is included'), ul('[Feature or deliverable]', '[Feature or deliverable]', '[Feature or deliverable]'), p('**Not included:** [what the client could expect but is not part of this price]'),
    h(2, 'Timeline'), table([['Step', 'What you get', 'Ready after'], ['1. Plan and design', '[deliverable]', '[1 week]'], ['2. Development', '[deliverable]', '[3 weeks]'], ['3. Testing and launch', '[deliverable]', '[1 week]']], { widths: [200, 290, 150] }),
    h(2, 'Price'), table([['Part', 'Price'], ['[Design]', '[price]'], ['[Development]', '[price]'], ['**Total**', '**{{lead.value}}**']], { widths: [440, 200], right: [1] }), p('Payment is made in parts, one for each step that is finished.'),
    h(2, 'Why {{company.name}}'), p('[Two similar projects with their results and links.]'),
    h(2, 'Next step'), p('Reply with your questions or a yes, and we will start on [date]. This proposal is valid for [30] days.'), signed('For {{company.name}}', 'Agreed by {{lead.client}}'),
  )),
  standard('quotation', 'bd', 'lead', 'Short quotation', 'One page with a price', doc(
    h(1, 'Quotation'), p('For **{{lead.client}}**, {{lead.country}}\n{{today}}, reference {{document.number}}'), p('Dear {{lead.clientFirstName}},'), p('Thank you for your interest. This is our price for {{lead.title}}:'),
    table([['Work', 'Price'], ['[what is done]', '[price]'], ['[what is done]', '[price]'], ['**Total**', '**{{lead.value}}**']], { widths: [440, 200], right: [1] }),
    ul('Ready in [number] weeks from the start', '[Number] rounds of changes are included', 'Valid until [date]'), p('Kind regards,\n{{me.name}}\n{{company.name}}'),
  )),
  standard('service-agreement', 'bd', 'project', 'Service agreement', 'For direct clients. Have a lawyer read it once', doc(
    h(1, 'Service agreement', 'center'), p('Made on {{today}} between **{{company.name}}**, {{company.address}} ("we"), and **{{project.client}}** ("the client"). Reference {{document.number}}.'),
    h(3, '1. The work'), p('We carry out the project **{{project.name}}**:'), p('{{project.description}}'),
    h(3, '2. Time'), p('Work starts on {{project.start}} and is planned to be finished on {{project.deadline}}. The dates move when the client\'s answers, files or access arrive late.'), block('project.milestones'),
    h(3, '3. Price and payment'), p('The price is **{{project.price}}**. Payment is made [for each milestone] within [14] days after the invoice. Work can pause while a payment is late.'),
    h(3, '4. Changes'), p('[Two] rounds of changes for each milestone are included. Other work is agreed in writing first, with its price and time.'),
    h(3, '5. Ownership'), p('Once everything is paid, the finished work belongs to the client. We keep our own tools and may show the project in our portfolio unless the client objects.'),
    h(3, '6. Confidentiality'), p('Both sides keep each other\'s private information, logins and data to themselves, also after the project.'),
    h(3, '7. After delivery'), p('We repair errors in our work free of charge for [30] days after delivery. Hosting, licences and new features are separate.'),
    h(3, '8. Ending'), p('Either side can end this agreement with [14] days of written notice. Work that was done until then is paid.'), h(3, '9. Law'), p('The law of [country] applies.'), signed('For {{company.name}}', 'For {{project.client}}'),
  )),
  standard('client-nda', 'bd', 'lead', 'Confidentiality agreement for a client', 'Before a client shares their idea or data', doc(
    h(1, 'Mutual confidentiality agreement', 'center'), p('Made on {{today}} between **{{company.name}}** and **{{lead.client}}**, who want to talk about {{lead.title}}.'),
    ol('Private information is everything one side shares that is not public, such as ideas, data, code, designs and prices.', 'The other side uses it only for this project and shares it only with people who need it and keep it private too.', 'This does not cover what was already known, becomes public without fault, or must be given by law.', 'On request, the information is returned or deleted.', 'This agreement is valid for [2] years from today. The law of [country] applies.'), signed('For {{company.name}}', 'For {{lead.client}}'),
  )),

  // ── Projects ──────────────────────────────────────────────────────────────
  standard('status-report', 'projects', 'project', 'Project status report', 'A regular update for the client', doc(
    h(1, 'Status report: {{project.name}}'), facts([['Client', '{{project.client}}'], ['Date', '{{today}}'], ['Project manager', '{{project.managers}}'], ['Stage', '{{project.stage}}'], ['Progress', '{{project.progress}}'], ['Deadline', '{{project.deadline}}']]),
    h(3, 'In short'), p('[Is the project on track? One or two sentences.]'), h(3, 'Milestones'), block('project.milestones'), h(3, 'Done since the last report'), ul('[what was finished]'), h(3, 'Next'), ul('[what comes next]'), h(3, 'What we need from you'), ul('[question, file or approval, with a date]'),
  )),
  standard('project-acceptance', 'projects', 'project', 'Project acceptance form', 'Signed by the client at delivery', doc(
    h(1, 'Project acceptance'), facts([['Project', '{{project.name}}'], ['Client', '{{project.client}}'], ['Project manager', '{{project.managers}}'], ['Delivered on', '{{project.delivered}}'], ['Free support until', '{{project.supportUntil}}']]),
    h(3, 'What was delivered'), block('project.milestones'), h(3, 'Handed over'), ul('[Source code or files, and where they are]', '[Who has the logins]', '[Manual or training]'),
    p('The client has checked the work and accepts it. Small points that are still open: [none, or a list with dates].'), signed('For {{company.name}}', 'For {{project.client}}'),
  )),
  standard('meeting-notes', 'projects', 'project', 'Meeting notes', 'What was discussed and who does what', doc(
    h(1, 'Meeting notes: {{project.name}}'), facts([['Date', '{{today}}'], ['Present', '[names]'], ['Written by', '{{me.name}}']]), h(3, 'Discussed'), ul('[topic and outcome]'), h(3, 'Decided'), ul('[decision]'),
    h(3, 'To do'), table([['What', 'Who', 'By when'], ['[task]', '[name]', '[date]'], ['[task]', '[name]', '[date]']], { widths: [380, 130, 130] }),
  )),

  // ── General ───────────────────────────────────────────────────────────────
  standard('company-letter', 'general', 'none', 'Company letter', 'Any letter on the company paper', doc(
    ...HEAD, p('[Name]\n[Address]'), h(2, '[Subject]'), p('Dear [name],'), p('[Your text]'), ...fromUs,
  )),
  standard('notice', 'general', 'none', 'Notice to the team', 'For the notice board or an email', doc(
    h(1, 'Notice', 'center'), p('{{today}}, reference {{document.number}}', 'center'), h(2, '[Subject]'), p('To everyone at {{company.name}},'), p('[What changes, from when, and for whom.]'), p('If you have questions, ask {{me.name}}.'), p('{{me.name}}\n{{me.designation}}'),
  )),
];
