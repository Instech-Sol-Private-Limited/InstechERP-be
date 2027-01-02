// What the HR department offers to automations.
const Candidate = require('../../models/Candidate');
const Employee = require('../../models/Employee');
const { STAGES } = Candidate;
const Journey = require('../../models/Journey');
const Policy = require('../../models/Policy');
const User = require('../../models/User');
const { ASSIGNEES } = require('../../utils/hr/journeySteps');
const { ownsStep } = require('../../utils/hr/journeys');
const { todayKey } = require('../../utils/calendar');

const sentence = (value) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
const choice = (key, label, values) => ({ key, label, type: 'choice', options: values.map((value) => ({ value, label: sentence(value) })) });
const text = (key, label) => ({ key, label, type: 'text' });
const position = text('position', 'Position');
const category = choice('category', 'Category', Policy.CATEGORIES);

const RECRUITMENT = { group: 'Recruitment', recordLabel: 'Candidate', link: '/hr?tab=recruitment', roleLinks: { project_manager: '/dashboard/hiring', bd_manager: '/dashboard/hiring', accountant: '/dashboard/hiring', admin: '/dashboard/hiring' }, about: 'none' };
const OFFER = { ...RECRUITMENT, fields: [position], people: [{ key: 'preparer', label: 'Whoever prepared it' }] };
const REQUESTER = [{ key: 'requester', label: 'The person who asked' }];
const INTERVIEWER = [{ key: 'interviewer', label: 'The interviewers' }];
// Managers outside HR have their own page for steps, and read policies in the portal.
const managersGo = (page) => ({ project_manager: page, bd_manager: page, accountant: page, admin: page });
const JOINING = { group: 'Joining', recordLabel: null, link: '/hr?tab=onboarding', roleLinks: managersGo('/dashboard/steps') };
const STEPS = { group: 'Joining and leaving steps', link: '/dashboard/steps', portalLink: '/portal?tab=overview' };
const STEP_OWNER = [{ key: 'stepOwner', label: 'Whoever has the step' }];
const AUDIENCE = [{ key: 'audience', label: 'Everyone the policy is for' }];
const LEAVING = { group: 'Leaving', recordLabel: null, link: '/hr?tab=offboarding', roleLinks: managersGo('/dashboard/steps') };
const POLICIES = { group: 'Policies', recordLabel: 'Policy', link: '/hr?tab=policies', portalLink: '/portal?tab=policies', roleLinks: managersGo('/portal?tab=policies') };

const LOGIN = { group: 'Logins', recordLabel: null, fields: [], people: [{ key: 'asker', label: 'Whoever asked for it' }], link: '/dashboard/superadmin?show=waiting', roleLinks: { ...managersGo(''), hr: '/hr?tab=employees' } };

const person = (e) => ({ kind: 'employee', id: e._id, label: e.employeeName });
const onDay = (day) => ({ $gte: new Date(`${day}T00:00:00.000Z`), $lt: new Date(`${day}T23:59:59.999Z`) });

module.exports = {
  triggers: [
    { key: 'hr.opening.requested', label: 'Someone asks for a new position', fields: [text('department', 'Department')], people: REQUESTER, ...RECRUITMENT, recordLabel: 'Position' },
    { key: 'hr.opening.passed', label: 'A position needs the final approval', fields: [text('department', 'Department')], people: REQUESTER, ...RECRUITMENT, recordLabel: 'Position' },
    { key: 'hr.opening.approved', label: 'A position is opened', fields: [text('department', 'Department')], people: REQUESTER, ...RECRUITMENT, recordLabel: 'Position' },
    { key: 'hr.opening.rejected', label: 'A position is turned down', fields: [text('department', 'Department')], people: REQUESTER, ...RECRUITMENT, recordLabel: 'Position' },
    { key: 'hr.candidate.added', label: 'A candidate is added', fields: [position, choice('source', 'Source', Candidate.SOURCES)], ...RECRUITMENT },
    { key: 'hr.candidate.stage_changed', label: 'A candidate moves to a new stage', fields: [choice('stage', 'Stage', STAGES), position], ...RECRUITMENT, still: async ({ owner, event }) => !!(await Candidate.exists({ owner, _id: event.record.id, stage: event.data.stage })) },
    { key: 'hr.interview.scheduled', label: 'An interview is planned', fields: [position, { key: 'date', label: 'Date', type: 'date' }], people: INTERVIEWER, ...RECRUITMENT },
    {
      key: 'hr.interview.day', kind: 'date', label: 'Interview day', fields: [position], people: INTERVIEWER, ...RECRUITMENT,
      find: async ({ owner, day }) => {
        const rows = await Candidate.find({ owner, 'interviews.status': 'planned', stage: { $nin: ['hired', 'rejected', 'withdrawn'] } }).populate('opening', 'title').lean();
        return rows.flatMap((c) => c.interviews.filter((i) => i.status === 'planned' && todayKey(i.at) === day).map((i) => ({ employee: null, record: { kind: 'candidate', id: c._id, label: c.name }, data: { position: c.opening?.title || '' }, people: { interviewer: i.interviewers } })));
      },
    },
    { ...OFFER, key: 'hr.offer.waiting', label: 'A job offer needs approval' },
    { ...OFFER, key: 'hr.offer.approved', label: 'A job offer is approved' },
    { ...OFFER, key: 'hr.offer.returned', label: 'A job offer is sent back' },
    { key: 'hr.candidate.hired', label: 'A candidate is hired', fields: [position, { key: 'joiningDate', label: 'Joining date', type: 'date' }], ...RECRUITMENT, about: undefined, recordLabel: null },

    { ...LOGIN, key: 'hr.login.waiting', label: 'A login or role needs approval' },
    { ...LOGIN, key: 'hr.login.approved', label: 'A login or role is approved' },
    { ...LOGIN, key: 'hr.login.declined', label: 'A login or role is not approved' },

    { key: 'hr.onboarding.started', label: 'Onboarding starts', fields: [{ key: 'date', label: 'Joining date', type: 'date' }], ...JOINING },
    { key: 'hr.onboarding.completed', label: 'Onboarding is complete', fields: [], ...JOINING },
    { key: 'hr.probation.confirmed', label: 'Someone is confirmed after probation', fields: [], ...JOINING },
    {
      key: 'hr.probation.ends', kind: 'date', label: 'Probation ends', fields: [], ...JOINING,
      find: async ({ owner, day }) => (await Employee.find({ owner, status: 'active', confirmedOn: null, probationEndsOn: onDay(day) }).select('employeeName').lean()).map((e) => ({ employee: e._id, record: person(e), data: {} })),
    },

    { key: 'hr.offboarding.started', label: 'Offboarding starts', fields: [{ key: 'date', label: 'Last working day', type: 'date' }], ...LEAVING },
    { key: 'hr.offboarding.completed', label: 'Offboarding is complete', fields: [], ...LEAVING },
    {
      key: 'hr.offboarding.last_day', kind: 'date', label: 'Last working day', fields: [], ...LEAVING,
      find: async ({ owner, day }) => (await Journey.find({ owner, kind: 'offboarding', status: 'active', date: day }).populate('employee', 'employeeName').lean()).filter((j) => j.employee).map((j) => ({ employee: j.employee._id, record: { kind: 'offboarding', id: j._id, label: j.employee.employeeName }, data: {} })),
    },

    { key: 'hr.step.completed', label: 'A joining or leaving step is done', fields: [choice('list', 'List', ['onboarding', 'offboarding']), text('step', 'Step')], ...STEPS },
    {
      key: 'hr.step.due', kind: 'date', label: 'A joining or leaving step is due', fields: [choice('list', 'List', ['onboarding', 'offboarding']), choice('assignee', 'Whose step', ASSIGNEES), text('step', 'Step')], people: STEP_OWNER, ...STEPS,
      find: async ({ owner, day }) => {
        const rows = await Journey.find({ owner, status: 'active', 'steps.due': day }).populate('employee', 'employeeName manager').lean();
        const staff = await User.find({ $or: [{ companyOwner: owner }, { _id: owner }], status: 'active' }).select('role employee').lean();
        const ownerOf = (step, employee) => staff.filter((u) => ownsStep(u, step, employee)).map((u) => u._id);
        return rows.filter((j) => j.employee).flatMap((j) => j.steps.filter((s) => s.due === day && !s.doneAt).map((s) => ({ employee: j.employee._id, record: { kind: 'step', id: s._id, label: `${j.employee.employeeName}: ${s.title}` }, data: { list: j.kind, assignee: s.assignee, step: s.title }, people: { stepOwner: ownerOf(s, j.employee) } })));
      },
    },

    { key: 'hr.policy.sent_for_approval', label: 'A policy is sent for approval', fields: [category], ...POLICIES, about: 'none' },
    { key: 'hr.policy.returned', label: 'A policy is sent back', fields: [category], people: [{ key: 'writer', label: 'Whoever wrote it' }], ...POLICIES, about: 'none' },
    { key: 'hr.policy.published', label: 'A policy is published', fields: [category], people: AUDIENCE, ...POLICIES, about: 'none' },
    { key: 'hr.policy.acknowledged', label: 'Someone confirms a policy', fields: [category], ...POLICIES },
    {
      key: 'hr.policy.review', kind: 'date', label: 'A policy is due for review', fields: [], ...POLICIES, about: 'none',
      find: async ({ owner, day }) => (await Policy.find({ owner, archived: false, nextReview: day }).select('current.title').lean()).map((p) => ({ employee: null, record: { kind: 'policy', id: p._id, label: p.current?.title }, data: {} })),
    },
  ],
  templates: [
    {
      key: 'hr-policy', group: 'Policies', name: 'Tell people about a new policy', description: 'Asks everyone it is for to read and confirm it.',
      trigger: { key: 'hr.policy.published' },
      steps: [{ action: 'notify', config: { to: ['person:audience'], title: 'New policy: {{record}}', message: 'Please read it and confirm in your portal.' } }],
    },
    {
      key: 'hr-interview', group: 'Recruitment', name: 'Interview tomorrow', description: 'Reminds the interviewers the day before.',
      trigger: { key: 'hr.interview.day', config: { when: 'before', days: 1, time: '10:00' } },
      steps: [{ action: 'notify', config: { to: ['person:interviewer'], title: 'Interview with {{record}} tomorrow', message: 'Position: {{position}}. Add your scorecard right after it.' } }],
    },
    {
      key: 'hr-probation', group: 'Joining', name: 'Probation ends soon', description: 'Asks the manager for a recommendation two weeks before, and tells HR.',
      trigger: { key: 'hr.probation.ends', config: { when: 'before', days: 14, time: '09:00' } },
      steps: [
        { action: 'task', config: { to: ['manager'], title: 'Recommend what to do after probation: {{employee.name}}', details: 'Confirm, extend or end it. Talk it through with HR.', dueInDays: 7 } },
        { action: 'notify', config: { to: ['role:hr'], title: 'Probation of {{employee.name}} ends in two weeks', message: 'Their manager has been asked for a recommendation.' } },
      ],
    },
    {
      key: 'hr-step', group: 'Joining and leaving steps', name: 'Step due today', description: 'Reminds whoever has a joining or leaving step on the day it is due.',
      trigger: { key: 'hr.step.due', config: { when: 'on', time: '09:00' } },
      steps: [{ action: 'notify', config: { to: ['person:stepOwner'], title: 'Due today for {{employee.name}}', message: '{{step}}' } }],
    },
  ],
};
