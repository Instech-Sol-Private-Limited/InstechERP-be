// The company's policies, written for Instech Sol. {{rules}} come from utils/hr/policyFacts.js, so a figure is never typed
// here. They are added as drafts once (addPolicies below) and go through the normal approval.
// The legal figures that are written out were checked on 1 January 2027 for Islamabad:
// - Protection against Harassment of Women at the Workplace Act 2010, sections 3, 4, 6, 8 and 11
// - Maternity and Paternity Leave Act 2023, sections 3 and 4
// - West Pakistan Shops and Establishments Ordinance 1969, sections 7 to 19
const Policy = require('../../models/Policy');
const PolicySetting = require('../../models/PolicySetting');
const User = require('../../models/User');

// `confirm` is for the ones everybody has to sign for. The others are there to look things up.
const policy = (key, title, category, summary, body, { confirm = false } = {}) => ({ key, title, category, summary, body: body.trim(), mustConfirm: confirm });

const TEMPLATES = [
  policy('conduct', 'Code of conduct', 'conduct', 'How we treat each other, our clients and company property.', `
# What we expect
- Treat colleagues, clients and visitors with respect.
- Be honest about your work, your hours and your mistakes. A mistake you report early is easy to repair.
- Look after company equipment and use it for work.
- Keep client and company information private.
- Speak for the company only when it is your job. Ask before you post about a client or a project.

# Conflicts of interest
- Tell your manager about anything that could pull you in two directions, such as a relative at a client or a supplier.
- Do no paid work for others without written permission from the Operations Manager.
- Never work for a client of {{company.name}} on your own account, on a freelance platform or outside it.

# What is not acceptable
- Harassment, bullying or discrimination of any kind.
- Giving or taking bribes. A gift worth more than {{conduct.gift}} is refused or handed to the Operations Manager.
- Coming to work under the influence of alcohol or drugs.
- False hours, false expenses, or a false record of any kind in the ERP.
- Using company accounts or licences for private projects.

# If something goes wrong
- Talk to your manager or HR. You will not be punished for raising a concern in good faith.
- What happens after that is in the policies Raising a concern and Discipline.`, { confirm: true }),

  policy('attendance', 'Attendance and working hours', 'work', 'Working hours, being late, and what to do when you cannot come in.', `
# Working hours
- {{work.shifts}}
- Your own shift is in your portal. If it differs from this list, the portal is right.
- The break is {{work.break}}. If your shift has no set break, agree on one with your manager.

# Checking in and out
- Check in when you start and check out when you leave, every day.
- At the office you use the attendance device. People who are not on the device use the portal.
- Check in for yourself only. Checking in for somebody else is treated as a false record.

# Being late or leaving early
- You are on time up to {{work.grace}} after your shift starts. After that the day counts as late.
- Leaving more than {{work.early}} before the end of your shift counts as leaving early.
- Tell your manager before your shift starts if you will be late, and before you leave if you have to go early.
- {{work.lates}} late arrivals in a month lead to a talk with your manager.

# Not coming in
- Tell your manager before your shift starts, and ask for leave in the portal the same day.
- {{work.noCheckIn}} Absent days are not paid.
- {{work.noCheckOut}}
- {{work.absent}} working days in a row without a word are treated as serious misconduct.

# Corrections
- Look at your timesheet in the portal every week.
- You can ask for a correction for a day up to {{fix.days}} days back, {{fix.limit}} a month. Problems with the device do not count towards this.
- A correction is answered by {{steps.attendance}}.

# Overtime
- Your manager agrees to overtime before it starts. Overtime nobody agreed to is not paid.
- {{work.overtimeFrom}}
- Approved overtime is paid at {{work.overtime}}.`, { confirm: true }),

  policy('leave', 'Leave', 'leave', 'The kinds of leave, how much you get and how to ask for it.', `
# What you are entitled to
- Annual leave: {{leave.annual}} days a year, after {{leave.after}} months of service.
- Casual leave: {{leave.casual}} days a year, for things that cannot be planned. It is normally not more than three days at a time.
- Sick leave: {{leave.sick}} days a year. A medical note is needed when you are ill for more than {{leave.note}} days in a row.
- Public holidays: {{leave.holidays}} paid days a year. HR announces the dates, and dates that depend on the moon as soon as they are known.

# Family
- Maternity leave is fully paid: 180 days for the first child, 120 for the second and 90 for the third.
- Paternity leave is fully paid, up to 30 days, for the first three children.
- After a death in your close family you get {{leave.family}} days of paid leave.
- None of these are taken from your annual leave.

# Hajj, Umrah and longer absences
- These are taken from annual leave first, and after that as unpaid leave.
- Ask as early as you can, so your work can be handed over.

# How to ask
- Request leave in the portal. You see there how many days you have left.
- Ask for planned leave at least {{leave.ahead}} days before.
- Your request goes to {{steps.leave}}.
- Do not book travel before your leave is approved.
- When you fall ill, tell your manager before your shift starts and send the request as soon as you can.

# While you are away
- Hand over what cannot wait, and say who looks after it.
- Nobody expects you to answer messages during your leave.`, { confirm: true }),

  policy('harassment', 'Protection against harassment', 'conduct', 'What harassment is, how to report it and what happens next.', `
# Our rule
- Harassment is not tolerated from anyone: not at the office, at a client, at an event or online.
- It includes unwelcome advances, requests, comments, messages, images or gestures, demeaning remarks, and treating somebody worse for refusing or for complaining.
- This policy protects everybody who works here, whatever their gender and their kind of contract.

# How to report it
- Go to any member of the inquiry committee, in writing or in person. They help you to write it down.
- The committee: {{contact.committee}}.
- You can also write to {{contact.hr}}.
- You may go straight to the Federal Ombudsperson for protection against harassment instead. You do not need our permission for it.

# What happens next
- Within 3 days of a written complaint, the committee tells the accused person in writing what the complaint is.
- The accused person has 7 days to answer in writing.
- The committee hears both sides and the witnesses, and gives its findings within 30 days of starting.
- The company carries out the decision within one week after that.
- Either side can appeal to the Ombudsperson within 30 days of the decision.

# What can follow
- A reprimand, a promotion or increment held back for a time, or compensation to the person who was harmed.
- In serious cases a lower position or dismissal.

# How we protect people
- Everything is kept confidential.
- Nobody is punished for a complaint in good faith or for being a witness. Whoever takes revenge is disciplined.
- The committee can change where or with whom people work while it looks into a complaint.

# Where to find this
- The code of conduct that comes with the law hangs in the office in English and Urdu.`, { confirm: true }),

  policy('security', 'Information security and acceptable use', 'security', 'Passwords, devices, code and client data.', `
# Accounts
- Use a password manager and a different password for every account. In the ERP a password has at least 10 characters.
- Two-step sign-in in the ERP is {{security.twoStep}}. Turn it on everywhere else it exists.
- Never share a login. Ask for your own access instead.
- Sign in with your company email for company work, never with a private one.

# Passwords of clients
- Passwords of clients belong in the password manager only. Never put them in a chat, an email, a sheet or a task.
- Ask the client for a login of your own wherever that is possible.
- When a project ends, the project manager asks the client to remove our access.

# Devices
- Lock your screen when you leave it, and install updates within a week.
- Install only software that you need for work and that has a valid licence.
- Report a lost or stolen device to the Operations Manager the same day.

# Code
- Keep code only in the company's or the client's repositories.
- Passwords and keys never go into code. If one does, tell your project manager at once and replace it.
- Nothing goes live without a review by somebody else.

# Client data
- Use client data only for the client's work, and take no more of it than you need.
- Do not test with real personal data when made-up data will do.
- Delete it from your computer when the project ends.

# If you think something happened
- Tell your manager and the Operations Manager straight away, even if you are not sure.
- Early reports are never punished. Hiding something is.`, { confirm: true }),

  policy('confidential', 'Confidentiality and ownership of work', 'security', 'What stays private, and who owns what we make.', `
# What is confidential
- Everything about clients and their projects that is not public: ideas, code, designs, data, prices and contracts.
- Salaries, personal details of colleagues, and the company's figures and plans.

# What that means
- Share it only with colleagues who need it for their work.
- Do not talk about clients in public places or post about them online.
- Show client work in a private portfolio only after the client and the Operations Manager have agreed in writing.
- This continues after you leave.

# Who owns the work
- What you make for {{company.name}} or its clients belongs to the company, or to the client once it is paid for.
- This covers code, designs, texts, videos, documents and ideas that come out of your work here.
- What you made before you joined, or in your own time with your own equipment and without company information, is yours.

# Code and pictures of others
- Use open source only under a licence that fits the project. Ask your project manager about GPL and similar licences.
- Use fonts, pictures, music and video only when we or the client have the right to use them.

# Personal details we keep about you
- The company keeps what it needs to employ and pay you. Your salary is seen only by the people who manage salaries.
- You can see and correct your own details in the portal.`, { confirm: true }),

  policy('ai', 'Using AI tools', 'security', 'What you can use AI for, and what never goes into it.', `
# What is fine
- Use AI to draft, explain, test, translate and get past a blank page.
- The AI help inside the ERP can be used for everything it offers.

# What never goes into an AI tool
- Passwords, keys and access details.
- Personal details of clients, their customers or colleagues.
- Client code or documents, unless the client and your project manager have approved that tool.

# You stay responsible
- Read and understand everything before you use it. "The AI wrote it" is not an answer to a client.
- Code from AI goes through the same review and testing as your own.
- Check facts, names, prices and links. AI gets them wrong with confidence.
- Do not present AI pictures or texts as handmade when a client asks.

# New tools
- Ask the Operations Manager before you sign up for a tool with your company email or connect it to company data.`),

  policy('clients', 'Working with clients and freelance platforms', 'conduct', 'How we talk to clients, and the rules that keep our Upwork and Fiverr profiles safe.', `
# How we talk to clients
- Be polite, clear and honest. Say what is late before the client asks.
- Answer within one working day, even if the answer is only when you will know more.
- Promise a price, a date or extra work only when it is your job to do so. Everybody else passes the question on to the project manager or BD.
- Write down in the ERP what was agreed in a call.

# Upwork and Fiverr
- Keep messages and payments on the platform for clients we met there. Never share contact details or take a payment outside it where the platform forbids it. One report can close a profile.
- Work only from the profiles you were given, and never share their logins.
- Log only hours that were really worked on that project.
- Never offer money, a discount or free work for a review, and never write a review for ourselves.
- Proposals say only what is true about our skills, our team and our earlier projects.

# When it becomes difficult
- Do not argue with a client in writing. Bring in the project manager or the BD Manager.
- If a client is abusive, stop the conversation and tell your manager. Nobody has to accept that.`, { confirm: true }),

  policy('remote', 'Working from home', 'work', 'When it is possible and what is expected.', `
# When it is possible
- We work from the office. Working from home is possible when your manager and the Operations Manager have agreed to it, for single days or for good.
- People who work remotely for good have this in their contract.

# What we expect
- Work your normal shift and check in and out in the portal.
- Be reachable for your team during your shift, and join calls on time.
- Work somewhere quiet and private enough for client calls.

# Security
- Use your company computer on a network with a password. Do not work on public Wi-Fi without a VPN.
- Nobody else in your home uses your work computer or sees client data.

# Equipment
- The company provides the computer. You provide the internet connection and a backup for it, unless your contract says otherwise.
- The company can end an agreement to work from home when it does not work out. Your manager tells you at least a week before.`),

  policy('equipment', 'Company equipment', 'work', 'What you get, how to look after it and how to return it.', `
# What you get
- HR notes in the ERP what you were given, and you sign the equipment form.
- It stays the property of {{company.name}}.

# Looking after it
- Keep food and drinks away from it, and never leave it in a car or a public place.
- Only the company has it repaired.
- Report damage, loss or theft the same day. A theft is also reported to the police.

# What it costs you
- Normal wear and honest accidents cost you nothing.
- Damage through carelessness can be charged, after you were heard and only as far as the law allows.

# Returning it
- Return everything on your last working day, or earlier when you are asked to, with its charger and accessories.
- Do not delete company work before you return a computer.`),

  policy('pay', 'Pay and benefits', 'pay', 'When you are paid, what is taken off and who to ask.', `
# Your salary
- Salaries are paid into your bank account by {{pay.day}}.
- Your payslip is in your portal once the salary is approved.
- Income tax and other deductions the law requires are taken off. Absent days and unpaid leave are not paid.

# If something is wrong
- Ask about it in the portal within a month. Your question is answered by {{steps.payroll}}.
- Corrections are added to the next salary.

# Increases
- Salaries are looked at every {{pay.review}} months, together with your reviews.
- An increase is valid once you have it in writing.

# Loans and advances
- You can ask for an advance or a loan. Accounts checks it and the Operations Manager decides.
- It is paid back from your salary in the parts that were agreed.

# Incentives and other benefits
- Incentives, medical cover and other benefits are those in your offer letter or contract.
- BD incentives are worked out on money that was received from the client, not on what was promised.

# Privacy
- Your salary is private. Please do not ask others about theirs.`),

  policy('expenses', 'Expenses', 'pay', 'What the company pays back and how to claim it.', `
# What is paid back
- Costs that were necessary for work and agreed before, such as travel to a client, software or office supplies.
- Ask before you spend. Something bought without asking may not be paid back.

# How to claim
- Send the claim in the portal within {{pay.claim}} days, with the receipt.
- It goes to {{steps.expense}}.
- Claim the real amount. A false claim is serious misconduct.

# Software and subscriptions
- The company buys these itself. Do not pay for them with your own card unless it was agreed.
- Tell Accounts when a subscription is no longer needed.

# What is not paid back
- Fines, private travel and the way to and from the office.`),

  policy('recruitment', 'Recruitment', 'hiring', 'How we decide to hire and how we choose, fairly.', `
# Before we look
- The manager requests the position in the ERP, HR checks it and the Operations Manager opens it.
- The skills we score are written down before the first interview.

# How we choose
- Every candidate for a position is asked the same core questions.
- Every interviewer fills in their own scorecard before hearing what the others think, with an example for each score.
- We decide on skills and evidence, never on gender, religion, ethnicity, age, disability or family.
- A test task is short and is never work for a client.
- Relatives and friends are welcome to apply, but the person who knows them does not interview them.

# After the decision
- Offers are approved by the Operations Manager before they are sent.
- Everyone who was interviewed gets an answer within {{hire.answer}} days.
- We keep the details of people we did not hire for at most {{hire.keep}} months.
- We never ask a candidate for money, or keep original documents.`),

  policy('probation', 'Probation', 'hiring', 'What happens in the first months and how it ends.', `
# How long
- Probation lasts {{join.probation}} months from your joining date, unless your contract says something else.
- It can be extended once, by up to {{join.longer}} months, with the reason in writing.

# During probation
- You and your manager agree goals for 30, 60 and 90 days and check them together.
- You get honest feedback early, so nothing at the end is a surprise.
- Notice during probation is {{join.notice}} days on both sides.

# At the end
- Your manager recommends, HR decides, and you get the result in writing before probation ends.
- After confirmation the normal notice applies.`),

  policy('performance', 'Performance and KPIs', 'performance', 'How work is measured, reviewed and improved.', `
# KPIs
- Every manager sets a few clear KPIs for the team, with a monthly target.
- You know your targets before the month starts.
- KPIs help to talk about work. They are never the only reason for a decision.

# Reviews
- Your manager reviews every month and talks it through with you.
- You can write down your own view, also when you do not agree.

# When it is not going well
- First we talk, and agree what help you need.
- If it does not improve, you get a written plan with clear goals for {{perform.plan}} days.
- If the goals are not met, HR and your manager decide the next step together with the Operations Manager.`),

  policy('planning', 'Planning and focus', 'work', 'How we decide what to work on, finish it, and protect time to think.', `
# What we work on
- The company sets a few goals every quarter. Every project and every team can say which goal it helps.
- Work on a project is planned in sprints of one or two weeks, with one goal for each sprint.
- Work that is not in the ERP is not planned. If a client or a colleague asks you for something new, it becomes a task first.
- Your manager decides what comes first. When everything is urgent, ask, and do not guess.

# Small and finished
- Work on at most {{plan.wip}} tasks at the same time. Finish one before you start the next.
- A task that takes longer than {{plan.size}} working days is split into smaller ones that can each be checked.
- Before you start, you know what the task is for, when it is due and how somebody will check it. If one of these is missing, ask.
- A task is done when it was checked, works, and somebody else can go on with it. "Nearly done" is not done.

# Every day
- Write your daily update: what you finished, what comes next and what stops you.
- Say that you are stuck the same day. Your manager answers it before starting anything new.
- Log your hours on the task you worked on. We use them to plan and to price better, not to compare people.

# Time to concentrate
- Everybody gets {{plan.focus}} a day without meetings. Calls with clients are planned around it where possible.
- A meeting has a purpose, an end and a written result. If a message is enough, send a message.
- You do not have to answer messages at once. For something that cannot wait, people call you.

# A pace we can keep
- Long hours are no sign of good work. If a plan only works with overtime, the plan is changed.
- Outside your shift you do not have to read or answer messages, except in an emergency that was agreed.`),

  policy('quality', 'Quality, code review and going live', 'work', 'What every piece of work goes through before a client sees it.', `
# Before a colleague sees it
- Test your own work first, also on a phone when it has a screen.
- Keep a change small enough to read in one go, and say what it does and how you tested it.

# Code review
- Somebody else reads every change before it goes live. Ask for it in the ERP.
- A review is answered by the end of the next working day. It comes before starting something new.
- Comment on the work and never on the person. Say what has to change and what is only a suggestion.
- Code written with AI is reviewed like any other. You must be able to explain every line you hand in.

# Going live
- The project manager agrees when. We do not go live at the end of a shift or before a day off, unless the client needs it.
- Know how to go back before you go live, and watch it afterwards.
- Work that is not code, such as designs, texts and proposals, is also checked by a second person before a client gets it.

# When something goes wrong
- Tell the project manager at once. First we help the client, then we look for the cause.
- After a serious problem, such as a site that was down, lost data or a missed delivery, the team writes down within {{own.review}} working days what happened, why, and what we change.
- It names causes and not guilty people. Each change gets one owner and a date in the ERP.`),

  policy('ownership', 'Ownership and accountability', 'performance', 'Who answers for what, and what we do when a promise slips.', `
# One owner
- Every task, project, client and decision has one owner. Others can help, but one person answers for it.
- An owner can ask for help, time or a decision. An owner does not stay silent.
- When you hand something over, it is yours until the other person has accepted it.

# Keeping promises
- Promise a date only after you have looked at the work.
- When a date is in danger, say so as soon as you know, with the reason and a new date. A delay told early can be solved. A delay told on the last day cannot.
- Agreements are written down in the ERP the same day, including what was decided, by whom and why.

# Mistakes
- Say it, repair it, and help to stop it from happening again. Nobody is punished for an honest mistake that they report.
- Hiding a mistake, giving false hours or blaming somebody else is misconduct.

# What managers answer for
- The team knows its goals, its targets and who does what.
- They talk with each person {{lead.oneToOne}}, about recent work, what comes next and what is in the way.
- Praise is given at once. Criticism is given early, in private and with an example.
- A team that misses its goals is first a question to its manager.

# How we look at figures
- A few figures together, never one alone: for example on time, accepted the first time, and how the client and the team feel about it.
- Hours, lines of code, and the number of tasks or messages never decide on their own about a rating or a salary.
- You can see the figures about yourself, and you can say what they do not show.

# When promises keep slipping
- First a talk about the cause: the plan, the skills, or the effort.
- After that the steps in the performance policy apply, and for broken rules those in the discipline policy. They are the same for everybody, managers included.`, { confirm: true }),

  policy('growth', 'Career growth and promotion', 'performance', 'What the next step looks like and how you get there.', `
# Two ways up
- You can grow as an expert or as a leader of people. Both are worth the same, and you can change from one to the other.

# What grows with each step
- Starting: you do clear tasks with help, and you ask early.
- Independent: you finish normal work on your own, on time, and your work is usually accepted the first time.
- Senior: you solve unclear problems, own a large part of a project, and make the people around you better.
- Lead: you answer for a whole project, a team or a field, and others can rely on your judgement.

# Career talk
- Every {{grow.talk}} months you and your manager talk about your future. It is separate from the monthly review.
- You leave with one or two skills to work on, how you will practise them, and when you look at them again.
- Keep your skills up to date in the ERP. Your manager confirms the level.

# Promotion
- You are ready when you have worked at the next level for about {{grow.proof}} months, and can show it with examples.
- You can ask for it yourself. Your manager writes down the reasons for and against, HR compares them with similar cases, and the Operations Manager decides.
- When the answer is not yet, you are told in writing what is missing and when we look again.
- Time in the company, friendship and working late are no reasons for a promotion. A higher offer from elsewhere is none either, so talk to us before you look for one.

# Open positions
- We tell the team about an open position before or when we advertise it. Everybody can apply.`),

  policy('learning', 'Learning and sharing knowledge', 'performance', 'Time and money to learn, and how we pass on what we know.', `
# Time to learn
- You have {{learn.hours}} hours a month to learn in working time. Plan them with your manager, so they do not disappear in a busy week.
- Learn what helps your work now or in your next step. AI tools, security, cloud and clear English are always fine.

# Courses and certificates
- The company pays for courses and exams that help your work. The budget is {{learn.budget}}.
- Ask before you book. Your manager looks at the use, and the normal steps for an expense apply.
- For an expensive course the company can ask for a written agreement before it starts. It says what you would pay back if you leave early, and that amount gets smaller every month. Without one you pay nothing back.

# New people
- Everybody who starts out gets an experienced colleague who reviews their work and explains why.
- Beginners learn to do the work themselves before they let AI do it, and they explain what the AI wrote.

# Passing it on
- After a course, show the team in a short talk or a note what you can use from it.
- Write down how something works when you were asked about it twice. Notes belong in the ERP, not in a private chat.
- Teaching counts in your review, the same as your own work.

# Thank you
- Thank colleagues in the ERP when they helped you. Managers look at it when they write a review.`),

  policy('grievance', 'Raising a concern', 'conduct', 'How to raise a problem at work and what we do about it.', `
# How to raise it
- Talk to your manager first, if you can.
- If it is about your manager, or you are not comfortable, write to {{contact.hr}} or send a request to HR in the portal.
- If it is about HR, go to the Operations Manager. If it is about the Operations Manager, go to the founder.
- For harassment there is a policy and a committee of its own.

# What happens
- You get a first answer within {{conduct.answer}} working days.
- We speak to everyone involved and keep it as private as we can.
- You are told the result, and you can ask the Operations Manager or the founder to look at it again.

# You are protected
- Nobody is treated worse for a concern raised in good faith, even if it turns out to be a mistake.`),

  policy('discipline', 'Discipline', 'conduct', 'What happens when a rule is broken, step by step.', `
# The steps
- A talk with your manager, for small things.
- A written warning, which says what has to change and by when.
- A last written warning.
- The end of employment.

# Serious misconduct
- Steps can be skipped for serious misconduct. Examples are theft, violence, harassment, false records, sharing client data or logins, and working for a client behind the company's back.
- Somebody can be sent home on full pay while it is looked into.

# What is always fair
- You are told in writing what it is about and get the chance to answer, before anything is decided.
- You can bring a colleague to the conversation.
- HR looks at how similar cases were handled.
- A dismissal is decided by the Operations Manager or the founder, in writing and with the reason.
- You can ask the founder to look at a decision again within 7 days.`),

  policy('safety', 'Health and safety', 'safety', 'A safe office, and what to do in an emergency.', `
# A safe office
- Keep walkways and exits free, and cables off the floor.
- Report anything broken or unsafe to HR the same day.
- There is no smoking or vaping inside the office.
- Stay at home when you have something others can catch.

# Healthy work
- Set up your chair and screen so that you sit comfortably. Ask HR if you need something else.
- Stand up and rest your eyes regularly, and take your break.
- If work is making you ill, tell your manager or HR. It stays private.

# In an emergency
- Call 1122 for an ambulance or the fire brigade, and 15 for the police.
- In a fire or an earthquake leave everything behind, use the stairs and not the lift, and wait together outside.
- Tell HR about every accident, also a small one.`),

  policy('exit', 'Leaving the company', 'exit', 'Notice, handover, company property and the final settlement.', `
# Notice
- After probation, notice is {{exit.notice}} days in writing, from either side. During probation it is {{join.notice}} days.
- The company can pay the notice period instead of having you work it.
- Leave during the notice period needs your manager's approval.

# Before your last day
- Write handover notes and go through them with your manager. Your open tasks and clients are passed on in the ERP.
- Return the computer, access card and everything else that belongs to the company.
- HR invites you to an exit interview. What you say is confidential.

# After your last day
- Your access to company systems ends on your last working day.
- The final settlement covers {{exit.covers}}, less anything you still owe. It is paid within {{exit.paid}} working days.
- You get an experience letter.
- What you know about clients and the company stays confidential.`),
];

const titleKey = (title) => String(title || '').trim().toLowerCase();
const draftOf = ({ key, ...content }) => content;

// An old example that nobody finished: never published, with [square brackets] left in it. It does not stand in the way.
const unfinished = (p) => !p.current && /\[[^\]\n]+\]/.test(p.draft?.body || '');

// Adds the written policies the company does not have yet, each of them once. One it wrote itself under the same title stays alone.
async function addPolicies(owner) {
  const [setting, have] = await Promise.all([PolicySetting.findOneAndUpdate({ owner }, { $setOnInsert: { owner } }, { upsert: true, new: true }), Policy.find({ owner }).select('draft.title draft.body current.title').lean()]);
  const titles = new Set(have.filter((p) => !unfinished(p)).flatMap((p) => [titleKey(p.draft?.title), titleKey(p.current?.title)]));
  let added = 0;
  for (const t of TEMPLATES) {
    if (setting.added.includes(t.key)) continue;
    // Marked first: when two servers start together, only one of them adds it.
    const mine = await PolicySetting.updateOne({ owner, added: { $ne: t.key } }, { $push: { added: t.key } });
    if (!mine.modifiedCount || titles.has(titleKey(t.title))) continue;
    await Policy.create({ owner, draft: draftOf(t), draftStatus: 'draft' });
    added += 1;
  }
  return added;
}

async function addPoliciesForAll() {
  await PolicySetting.init();
  for (const owner of await User.find({ role: 'superadmin' }).distinct('_id')) await addPolicies(owner);
}

module.exports = { TEMPLATES, addPolicies, addPoliciesForAll };
