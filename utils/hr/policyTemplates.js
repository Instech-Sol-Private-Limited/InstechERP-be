// Starting points for the policies a software firm needs. Everything in [square brackets] is for the
// company to decide; a policy cannot be sent for approval while one is left. Numbers that depend on
// provincial law are left open on purpose.
const policy = (key, title, category, summary, body) => ({ key, title, category, summary, body: body.trim() });

module.exports = [
  policy('conduct', 'Code of conduct', 'conduct', 'How we treat each other, our clients and company property.', `
# What we expect
- Treat colleagues, clients and visitors with respect.
- Be honest about your work, your hours and your mistakes.
- Look after company equipment and use it for work.
- Keep client and company information private.
- Tell your manager about anything that could be a conflict of interest, such as side work for a client or a competitor.

# What is not acceptable
- Harassment, bullying or discrimination of any kind.
- Taking or offering bribes or gifts worth more than [amount].
- Coming to work under the influence of alcohol or drugs.
- Using company accounts or licences for private projects.

# If something goes wrong
- Talk to your manager or HR. You will not be punished for raising a concern in good faith.
- HR listens to everyone involved before any decision is made.
- Depending on how serious it is, the result can be a talk, a written warning or the end of employment.`),
  policy('attendance', 'Attendance and working hours', 'work', 'Working hours, being late, and what to do when you cannot come in.', `
# Working hours
- Your working days and hours are those of your shift in the ERP.
- Check in and out every day, on the attendance device or in the portal.
- Overtime needs your manager's approval before you start.

# Being late or absent
- Tell your manager before your shift starts if you will be late or cannot come.
- [Number] late arrivals in a month lead to a talk with your manager.
- An absence without notice for [number] working days in a row is treated as serious.

# Corrections
- Check your timesheet in the portal and ask HR to correct mistakes before the end of the month.`),
  policy('leave', 'Leave', 'leave', 'The kinds of leave, how much you get and how to ask for it.', `
# What you are entitled to
- Annual leave: [number] days a year, after [number] months of service.
- Sick leave: [number] days a year. A medical note is needed after [number] days in a row.
- Casual leave: [number] days a year, for things that cannot be planned.
- Public holidays as announced by HR.
- Maternity, paternity, bereavement and Hajj leave: [your rules, checked against the law of your province].

# How to ask
- Request leave in the portal, for planned leave at least [number] days before.
- Your manager answers first, then HR, then the Operations Manager.
- Do not book travel before your leave is approved.

# Unused leave
- [What happens to unused leave at the end of the year and when someone leaves].`),
  policy('harassment', 'Protection against harassment', 'conduct', 'What harassment is, how to report it and what happens next.', `
# Our rule
- Harassment is not tolerated, from anyone, at the office, at client sites, at events or online.
- It includes unwelcome advances, comments, messages or images, demeaning remarks, and treating someone worse for refusing or for complaining.

# How to report it
- Go to any member of the inquiry committee, in writing or in person.
- The committee members are [name and phone], [name and phone] and [name and phone]. At least one of them is a woman.
- You can also go directly to the Ombudsperson.

# What happens next
- The person accused is told in writing within [number] days and has [number] days to answer.
- The committee gives its findings within [number] days.
- Everything is kept confidential.
- Nobody may be punished for making a complaint in good faith or for being a witness.

# Where to find this
- This policy and the official code of conduct are displayed at [place in the office].`),
  policy('security', 'Information security and acceptable use', 'security', 'Passwords, devices, code and client data.', `
# Accounts
- Use a password manager and a different password for every account.
- Turn on two-step sign-in wherever it exists.
- Never share a login. Ask for your own access instead.

# Devices
- Lock your screen when you leave it and keep the system up to date.
- Report a lost or stolen device to [name or role] within [number] hours.

# Code and client data
- Keep code only in company repositories, and never put passwords or keys in them.
- Use client data only for the client's work, and delete it when the project ends.
- Do not paste client data or private code into outside tools, including AI tools, unless [who] has approved the tool.

# If you think something happened
- Report it straight away to [name or role], even if you are not sure. Early reports are never punished.`),
  policy('remote', 'Working from home', 'work', 'Who can work from home, when, and what is expected.', `
# Who and when
- Working from home is possible for [roles or teams], up to [number] days a week.
- Agree the days with your manager in advance.

# What we expect
- Be reachable between [start] and [end].
- Check in and out in the portal, and join your team's calls.
- Work somewhere private enough for client calls, on a secure connection.

# Equipment
- The company provides [what]. [Who] pays for internet and electricity.`),
  policy('recruitment', 'Recruitment', 'hiring', 'How we decide to hire and how we choose, fairly.', `
# Before we look
- The manager requests the position in the ERP, HR checks it and the Operations Manager opens it.
- The skills we score are written down before the first interview.

# How we choose
- Every candidate for a position is asked the same core questions.
- Every interviewer fills in their own scorecard before hearing what the others think, with an example for each score.
- We decide on skills and evidence, never on gender, religion, ethnicity, age, disability or family.
- Relatives and friends are welcome to apply, but the person who knows them does not interview them.

# After the decision
- Offers are approved by the Operations Manager before they are sent.
- Everyone who was interviewed gets an answer within [number] days.
- We keep the details of people we did not hire for at most [number] months.`),
  policy('performance', 'Performance and KPIs', 'performance', 'How work is measured, reviewed and improved.', `
# KPIs
- Every manager sets a few clear KPIs for the team, with a monthly target.
- You know your targets before the month starts.

# Reviews
- Your manager reviews every month and talks it through with you.
- Pay and promotion reviews happen every [number] months.

# When it is not going well
- First we talk, and agree what help you need.
- If it does not improve, you get a written plan with goals for [number] days.
- If the goals are not met, HR and your manager decide the next step together.`),
  policy('probation', 'Probation', 'hiring', 'What happens in the first months and how it ends.', `
# How long
- Probation lasts [number] months from your joining date.
- It can be extended once, by up to [number] months, with the reason in writing.

# During probation
- You and your manager agree goals for 30, 60 and 90 days and check them together.
- Notice during probation is [number] days on both sides.

# At the end
- Your manager recommends, HR decides, and you get the result in writing before probation ends.`),
  policy('grievance', 'Raising a concern', 'conduct', 'How to raise a problem at work and what we do about it.', `
# How to raise it
- Talk to your manager first, if you can.
- If it is about your manager, or you are not comfortable, go to HR.
- If it is about HR, go to the Operations Manager.

# What happens
- You get a first answer within [number] working days.
- We speak to everyone involved and keep it as private as we can.
- You are told the result, and you can ask the Operations Manager to look at it again.`),
  policy('exit', 'Leaving the company', 'exit', 'Notice, handover, company property and the final settlement.', `
# Notice
- Notice is [number] days, in writing, from either side.
- Leave during the notice period needs your manager's approval.

# Before your last day
- Write handover notes and go through them with your manager.
- Return the laptop, access card and everything else that belongs to the company.
- HR invites you to an exit interview. What you say is confidential.

# After your last day
- Your access to company systems ends on your last working day.
- The final settlement covers salary to the last day, [unused leave, gratuity or provident fund], less anything you owe. It is paid within [number] days.
- You get an experience letter.`),
];
