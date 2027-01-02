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
    facts([['Position', '{{candidate.position}}'], ['Department', '{{candidate.department}}'], ['Kind of employment', '{{candidate.type}}'], ['Joining date', '{{candidate.joiningDate}}'], ['Probation', '{{candidate.probation}}'], ['Monthly gross salary', '{{candidate.salary}}'], ['Place of work', '{{candidate.location}}'], ['Working hours', '{{rules.hours}}']]),
    p('The salary is subject to the tax deductions that the law requires. Your employment contract follows when you accept this offer.'),
    p('On your first day, please bring your original CNIC, two photographs, your degrees, and the experience letter of your last employer.'),
    p('To accept, sign this letter and return it by [date]. After that day the offer is no longer valid.'),
    p('We look forward to working with you.'), signed('For {{company.name}}', 'Accepted by {{candidate.name}}'),
  ), { pay: true }),
  standard('employment-contract', 'hr', 'employee', 'Employment contract', 'Have a lawyer read it once before first use', doc(
    h(1, 'Employment contract', 'center'), p('Reference: {{document.number}}', 'center'),
    p('This contract is made on {{today}} between **{{company.name}}**, {{company.address}} (the "Company"), and **{{employee.name}}**, CNIC {{employee.cnic}}, living at {{employee.address}} (the "Employee").'),
    h(3, '1. Position'), p('The Employee works as {{employee.designation}} in the {{employee.department}} department and reports to {{employee.manager}}. The kind of employment is {{employee.type}}. The Company may give other reasonable work that fits the Employee\'s skills.'),
    h(3, '2. Start and probation'), p('Employment starts on {{employee.joined}}. Probation lasts {{rules.probation}} months. At the end the Company confirms the employment in writing, extends probation once, or ends it.'),
    h(3, '3. Place and hours of work'), p('The place of work is {{employee.workLocation}}. Working hours are {{employee.hours}}, with a break: {{rules.break}}. Overtime needs approval before it starts.'),
    h(3, '4. Salary'), p('The gross salary is **{{employee.salary}}** a month, paid by {{rules.payday}} to the Employee\'s bank account. Income tax and other deductions required by law are taken off.'),
    h(3, '5. Leave'), p('The Employee has {{rules.annualLeave}} days of annual leave, {{rules.casualLeave}} days of casual leave and {{rules.sickLeave}} days of sick leave a year, besides public holidays. Leave is requested in the Company\'s ERP and must be approved first.'),
    h(3, '6. Confidentiality'), p('The Employee keeps all information about the Company, its clients, their projects, source code, logins and prices private, during employment and after it ends. This information is used for work only.'),
    h(3, '7. Ownership of work'), p('Everything the Employee makes for the Company or its clients, including code, designs, texts and documents, belongs to the Company or to the client. The Employee signs whatever is needed to confirm this.'),
    h(3, '8. Other work and clients'), p('The Employee does no paid work for others without written permission. During employment and for [number] months after it, the Employee does not approach the Company\'s clients for own work.'),
    h(3, '9. Company equipment'), p('Equipment stays the property of the Company. The Employee takes good care of it, uses it for work, and returns it on the last working day.'),
    h(3, '10. Notice'), p('During probation either side can end this contract with {{rules.probationNotice}} days of notice. After confirmation the notice is {{rules.notice}} days in writing, or pay in place of notice. The Company can end the contract without notice for serious misconduct, after hearing the Employee.'),
    h(3, '11. Law'), p('The labour laws of Pakistan that apply in Islamabad apply. If part of this contract is not valid, the rest stays in force. Changes are made in writing and signed by both sides.'),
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
    p('All other terms of your contract stay the same. From now on the notice is {{rules.notice}} days from either side.'), p('Congratulations, and thank you for your work so far.'), ...fromUs,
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
  standard('internship-letter', 'hr', 'candidate', 'Internship letter', 'For an intern who was chosen', doc(
    ...HEAD, p('{{candidate.name}}\n{{candidate.email}}'), h(2, 'Internship as {{candidate.position}}'),
    p('Dear {{candidate.firstName}},'), p('We are pleased to offer you an internship at {{company.name}}:'),
    facts([['Position', '{{candidate.position}}'], ['Start', '{{candidate.joiningDate}}'], ['Length', '[number] months'], ['Working hours', '{{rules.hours}}'], ['Monthly stipend', '{{candidate.salary}}'], ['You will learn from', '[name of the mentor]']]),
    p('During the internship you work on real tasks under the guidance of your mentor, and you get feedback every week. What you learn about our clients and their projects stays confidential.'),
    p('Either side can end the internship with [7] days of notice. At the end you get a certificate. An internship is not a promise of a job, but we like to hire people we know.'),
    p('To accept, sign this letter and return it by [date].'), signed('For {{company.name}}', 'Accepted by {{candidate.name}}'),
  ), { pay: true }),
  standard('internship-certificate', 'hr', 'employee', 'Internship certificate', 'When an internship is finished', doc(
    p('Reference: {{document.number}}', 'center'), h(1, 'Certificate of internship', 'center'), p('This is to certify that', 'center'), h(2, '{{employee.name}}', 'center'),
    p('completed an internship as **{{employee.designation}}** at {{company.name}} from {{employee.joined}} to {{employee.lastDay}}.', 'center'),
    p('{{employee.firstName}} worked on [main tasks or projects] and showed [strengths, such as care, curiosity and team spirit]. We thank {{employee.firstName}} and wish them every success.', 'center'), ...fromUs,
  )),
  standard('promotion-letter', 'hr', 'employee', 'Promotion letter', 'For a new designation', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, 'Your promotion'),
    p('Dear {{employee.firstName}},'), p('We are happy to promote you from {{employee.designation}} to **[new designation]** from [date]. You earned it with [what the person achieved].'),
    p('In your new position you are responsible for:'), ul('[responsibility]', '[responsibility]'), p('If your salary changes, you get a separate letter about it. All other terms of your contract stay the same.'),
    p('Congratulations, and thank you for your work.'), ...fromUs,
  )),
  standard('probation-extension', 'hr', 'employee', 'Probation extended', 'When more time is needed', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, 'Your probation is extended'),
    p('Dear {{employee.firstName}},'), p('Your probation ends on {{employee.probationEnds}}. We talked about your work so far and have decided to extend it until **[date]**.'), p('The reason is: [what is not there yet].'),
    p('By then we would like to see:'), ul('[goal]', '[goal]'), p('{{employee.manager}} will help you and look at your progress with you every [two weeks]. All other terms stay the same.'), signed('For {{company.name}}', 'Received by {{employee.name}}'),
  )),
  standard('show-cause', 'hr', 'employee', 'Request for an explanation', 'Before any decision about misconduct', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, 'We ask for your explanation'),
    p('Dear {{employee.firstName}},'), p('We were told the following about you:'), ul('[What happened, with date and place]', '[Which rule it may break]'),
    p('Nothing has been decided. Please give us your side in writing by [date], [7] days from today. You can also ask for a meeting and bring a colleague.'), p('If we do not hear from you by then, we decide with what we know.'), signed('For {{company.name}}', 'Received by {{employee.name}}'),
  )),
  standard('improvement-plan', 'hr', 'employee', 'Improvement plan', 'Clear goals when work is not going well', doc(
    h(1, 'Improvement plan'), facts([['Employee', '{{employee.name}}'], ['Designation', '{{employee.designation}}'], ['Manager', '{{employee.manager}}'], ['From', '{{today}}'], ['Until', '[date]']]),
    h(3, 'What is not going well'), p('[Two or three sentences with examples.]'), h(3, 'Goals'), table([['Goal', 'How we measure it', 'By when'], ['[goal]', '[measure]', '[date]'], ['[goal]', '[measure]', '[date]']], { widths: [280, 230, 130] }),
    h(3, 'How we help'), ul('[training, time or a colleague who helps]'), h(3, 'Talks'), p('{{employee.manager}} and {{employee.firstName}} talk every [week]. At the end we decide together with HR what comes next.'), signed('For {{company.name}}', 'Agreed with {{employee.name}}'),
  )),
  standard('resignation-accepted', 'hr', 'employee', 'Resignation accepted', 'When somebody has resigned', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, 'We accept your resignation'),
    p('Dear {{employee.firstName}},'), p('We received your resignation of [date] and accept it. Your last working day is **{{employee.lastDay}}**.'), p('Until then, please:'),
    ul('Hand over your work to {{employee.manager}}', 'Return the computer, access card and other property of the company', 'Come to an exit interview with HR'),
    p('Your final settlement covers {{rules.settlement}}, less anything that is still open. Confidentiality continues after you leave.'), p('Thank you for your work. We wish you all the best.'), ...fromUs,
  )),
  standard('termination-letter', 'hr', 'employee', 'End of employment', 'Have a lawyer read it before you send it', doc(
    ...HEAD, p('{{employee.name}}\n{{employee.designation}}, {{employee.department}}'), h(2, 'End of your employment'),
    p('Dear {{employee.firstName}},'), p('Your employment at {{company.name}} ends on **[date]**. The reason is: [the reason, with the dates of earlier talks and letters].'),
    p('[Your notice period is {{rules.notice}} days and ends on that day. / Instead of working the notice period you are paid for it.]'), p('Please return everything that belongs to the company by your last day. Your final settlement covers {{rules.settlement}}, less anything that is still open.'),
    p('If you do not agree, you can write to [name] within 7 days, and your case is looked at again.'), signed('For {{company.name}}', 'Received by {{employee.name}}'),
  )),
  standard('clearance-form', 'hr', 'employee', 'Clearance form', 'Signed by each department before the final settlement', doc(
    h(1, 'Clearance form'), facts([['Employee', '{{employee.name}}'], ['Designation', '{{employee.designation}}'], ['Department', '{{employee.department}}'], ['Joined', '{{employee.joined}}'], ['Last working day', '{{employee.lastDay}}'], ['Reference', '{{document.number}}']]),
    p(''), table([['Department', 'What is checked', 'Done', 'Name and signature'], ['Manager', 'Work, files and clients are handed over', '', ''], ['IT', 'Logins are closed, company data is removed', '', ''], ['HR', 'Equipment and access card are returned, exit interview was held', '', ''], ['Accounts', 'Loans, advances and expenses are settled', '', '']], { widths: [100, 270, 60, 210] }),
    signed('For {{company.name}}', '{{employee.name}}'),
  )),
  standard('no-objection', 'hr', 'employee', 'No objection certificate', 'For a visa, studies or another application', doc(
    ...HEAD, h(2, 'No objection certificate', 'center'), p('To whom it may concern,'),
    p('This is to confirm that **{{employee.name}}**, CNIC {{employee.cnic}}, has worked at {{company.name}} as {{employee.designation}} since {{employee.joined}}.'),
    p('{{company.name}} has no objection to {{employee.firstName}} [travelling to (country) from (date) to (date) / studying at (place)]. Leave was approved for this time, and {{employee.firstName}} is expected back at work on [date].'),
    p('This certificate is issued on request and creates no obligation for {{company.name}}. To verify it, write to {{company.email}} or call {{company.phone}}.'), ...fromUs,
  )),
  standard('job-description', 'hr', 'none', 'Job description', 'For a job advert and the first interview', doc(
    h(1, '[Position]'), p('{{company.name}}, [place], [full-time]'), h(3, 'About us'), p('{{company.name}} is a software company in Islamabad. We build web and mobile apps, AI solutions and designs for clients around the world.'),
    h(3, 'What you will do'), ul('[task]', '[task]', '[task]'), h(3, 'What you bring'), ul('[skill you cannot do without]', '[skill you cannot do without]'), h(3, 'Nice to have'), ul('[skill]'),
    h(3, 'What we offer'), ul('Working hours: {{rules.hours}}', '{{rules.annualLeave}} days of annual leave besides public holidays', '[training, medical cover or other benefits]'), h(3, 'How to apply'), p('Send your CV and examples of your work to {{rules.hrEmail}} by [date].'),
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

  standard('purchase-order', 'accounts', 'none', 'Purchase order', 'To order something from a supplier', doc(
    h(1, 'Purchase order'), table([[['**To**', '[Supplier]', '[Address]'], ['**Order number:** {{document.number}}', '**Date:** {{today}}', '**Deliver by:** [date]']]], { head: false, plain: true, widths: [340, 300] }),
    p(''), table([['Item', 'Quantity', 'Price (PKR)', 'Amount (PKR)'], ['[item]', '[1]', '[price]', '[amount]'], ['[item]', '[1]', '[price]', '[amount]'], ['', '', '**Total with tax**', '**[amount]**']], { widths: [280, 90, 130, 140], right: [1, 2, 3] }),
    p('Deliver to: {{company.address}}'), p('Please write our order number on your invoice. We pay within [14] days after the delivery and a correct invoice with your NTN.'), ...fromUs,
  )),
  standard('payment-voucher', 'accounts', 'none', 'Payment voucher', 'For a payment in cash or without an invoice', doc(
    h(1, 'Payment voucher'), facts([['Voucher number', '{{document.number}}'], ['Date', '{{today}}'], ['Paid to', '[name and CNIC]'], ['Amount', 'PKR [amount]'], ['In words', '[amount in words]'], ['For', '[reason]'], ['Paid by', '[cash, cheque number or transfer]']]),
    signed('Approved for {{company.name}}', 'Received by'),
  )),
  standard('staff-loan', 'accounts', 'employee', 'Loan agreement with an employee', 'After the loan is approved in the ERP', doc(
    h(1, 'Loan agreement', 'center'), p('Made on {{today}} between **{{company.name}}** and **{{employee.name}}**, CNIC {{employee.cnic}}. Reference {{document.number}}.'),
    ol('{{company.name}} lends {{employee.firstName}} PKR [amount], paid out on [date], without interest.', 'It is paid back in [number] parts of PKR [amount], taken from the salary from [month] on.', '{{employee.firstName}} can pay back more or everything earlier.', 'If the employment ends, what is still open is taken from the final settlement as far as the law allows. The rest is paid within [30] days.', 'Changes are made in writing.'),
    signed('For {{company.name}}', '{{employee.name}}'),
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

  standard('work-order', 'bd', 'project', 'Statement of work', 'Exactly what is built, for a project that is won', doc(
    h(1, 'Statement of work: {{project.name}}'), facts([['Client', '{{project.client}}'], ['Start', '{{project.start}}'], ['Deadline', '{{project.deadline}}'], ['Price', '{{project.price}}'], ['Reference', '{{document.number}}']]),
    h(3, 'Goal'), p('{{project.description}}'), h(3, 'What we deliver'), table([['Part', 'What exactly', 'Finished when'], ['[part]', '[description]', '[how the client can check it]'], ['[part]', '[description]', '[how the client can check it]']], { widths: [140, 270, 230] }),
    h(3, 'Milestones'), block('project.milestones'), h(3, 'Not included'), ul('[what the client could expect]'), h(3, 'What we need from the client'), ul('[access, texts, pictures, with a date]'),
    h(3, 'Changes'), p('New wishes are written down with their price and time, and start after a yes in writing.'), signed('For {{company.name}}', 'For {{project.client}}'),
  )),
  standard('support-agreement', 'bd', 'project', 'Support and maintenance agreement', 'Monthly care after the launch. Have a lawyer read it once', doc(
    h(1, 'Support and maintenance agreement', 'center'), p('Made on {{today}} between **{{company.name}}** ("we") and **{{project.client}}** ("the client") for **{{project.name}}**. Reference {{document.number}}.'),
    h(3, '1. What is included'), ul('Updates of the software, and a check that everything works afterwards', 'A backup every [day]', 'Repair of errors', '[Number] hours of small changes a month. Hours that are not used are not carried over'),
    h(3, '2. How fast we answer'), table([['What happened', 'First answer', 'We work on it'], ['Nothing works', '[4 working hours]', 'Until it is solved'], ['Something important does not work', '[1 working day]', 'In the next [2] working days'], ['A question or small change', '[2 working days]', 'As agreed']], { widths: [260, 180, 200] }), p('Our working hours are {{rules.hours}}, Pakistan time.'),
    h(3, '3. Price'), p('[Price] a month, paid in advance. More hours cost [price] an hour and are agreed first.'), h(3, '4. Not included'), p('New features, hosting, licences, and damage done by others.'), h(3, '5. Time'), p('This agreement starts on [date] and runs from month to month. Either side can end it with [30] days of written notice.'), signed('For {{company.name}}', 'For {{project.client}}'),
  )),
  standard('case-study', 'bd', 'project', 'Case study', 'For proposals and the website, after the client agreed', doc(
    h(1, '{{project.name}}'), p('[One sentence on what changed for the client.]'), h(2, 'The client'), p('[Who they are and what they do.]'), h(2, 'The problem'), p('[What did not work before.]'), h(2, 'What we built'), p('{{project.description}}'), ul('[feature that mattered]', '[feature that mattered]'),
    h(2, 'The result'), ul('[a true number, such as orders, time saved or visitors]'), h(2, 'What the client says'), p('"[quote that the client agreed to]"'),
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
  standard('requirements', 'projects', 'project', 'Requirements', 'What has to be built, agreed before the work starts', doc(
    h(1, 'Requirements: {{project.name}}'), facts([['Client', '{{project.client}}'], ['Project manager', '{{project.managers}}'], ['Deadline', '{{project.deadline}}'], ['Written on', '{{today}}']]),
    h(3, 'Goal'), p('{{project.description}}'), h(3, 'Who uses it'), ul('[kind of user and what they want to do]'), h(3, 'What it must do'), table([['Number', 'The user can', 'It is right when', 'Priority'], ['1', '[action]', '[how to check it]', '[must]'], ['2', '[action]', '[how to check it]', '[should]']], { widths: [70, 230, 230, 110] }),
    h(3, 'Other needs'), ul('Devices and browsers: [list]', 'Languages: [list]', 'Connected systems: [list]', 'Personal data: [what is stored and who sees it]'), h(3, 'Not part of this project'), ul('[what was left out]'), h(3, 'Open questions'), ul('[question, and who answers it by when]'), signed('For {{company.name}}', 'For {{project.client}}'),
  )),
  standard('change-request', 'projects', 'project', 'Change request', 'For a new wish during the project', doc(
    h(1, 'Change request: {{project.name}}'), facts([['Client', '{{project.client}}'], ['Number', '{{document.number}}'], ['Date', '{{today}}']]), h(3, 'What changes'), p('[Description.]'), h(3, 'Why'), p('[Reason.]'),
    h(3, 'What it means'), facts([['Extra time', '[days]'], ['New deadline', '[date, now {{project.deadline}}]'], ['What else it touches', '[parts of the project]']]), p('The price is agreed with your contact in Business Development. The work starts after a yes in writing.'), signed('For {{company.name}}', 'For {{project.client}}'),
  )),
  standard('test-report', 'projects', 'project', 'Test report', 'Before a delivery or a release', doc(
    h(1, 'Test report: {{project.name}}'), facts([['Date', '{{today}}'], ['Tested by', '{{me.name}}'], ['Version', '[version or link]'], ['Devices and browsers', '[list]']]),
    h(3, 'Result'), p('[Ready or not ready, in one sentence.]'), table([['What was tested', 'Result', 'Remarks'], ['[function]', '[works]', ''], ['[function]', '[does not work]', '[what happens]']], { widths: [260, 130, 250] }), h(3, 'Errors that are still open'), ul('[error, how serious it is and who repairs it]'),
  )),
  standard('handover-notes', 'projects', 'project', 'Project handover', 'For the client or the next developer', doc(
    h(1, 'Handover: {{project.name}}'), facts([['Client', '{{project.client}}'], ['Project manager', '{{project.managers}}'], ['Delivered on', '{{project.delivered}}'], ['Free support until', '{{project.supportUntil}}']]),
    h(3, 'Where everything is'), table([['What', 'Where', 'Who has access'], ['Live project', '[link]', ''], ['Code', '[link]', ''], ['Designs', '[link]', ''], ['Hosting and domain', '[provider]', '']], { widths: [170, 270, 200] }), p('Passwords are never written here. They are shared through a password manager.'),
    h(3, 'How to run and update it'), ol('[step]', '[step]'), h(3, 'Good to know'), ul('[what is unusual, what must not be changed, what runs by itself]'), h(3, 'Costs that come back'), ul('[hosting, domain or licence, with price and date]'),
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
