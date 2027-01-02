// What training and staff surveys offer to automations. Never what somebody answered, and never a cost.
const Survey = require('../../models/Survey');
const SurveyTally = require('../../models/SurveyTally');
const SurveyTurnout = require('../../models/SurveyTurnout');
const Training = require('../../models/Training');
const User = require('../../models/User');
const { todayKey } = require('../../utils/calendar');

const KINDS = Training.schema.path('kind').enumValues;
const TRAINING = {
  group: 'Training', recordLabel: 'Training', link: '/dashboard/training', portalLink: '/portal?tab=training', roleLinks: { admin: '/portal?tab=training' },
  fields: [{ key: 'kind', label: 'Kind', type: 'choice', options: KINDS.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })) }, { key: 'provider', label: 'Given by', type: 'text' }, { key: 'dueOn', label: 'To finish by', type: 'date' }],
};
const SURVEY = { group: 'Staff surveys', about: 'none', recordLabel: 'Survey', link: '/portal?tab=surveys', portalLink: '/portal?tab=surveys' };
const LAST_DAY = { key: 'closesOn', label: 'Last day to answer', type: 'date' };

const rowsOf = async (filter) => (await Training.find(filter).populate('employee', 'status').lean()).filter((t) => t.employee?.status === 'active')
  .map((t) => ({ employee: t.employee._id, record: { kind: 'training', id: t._id, label: t.title }, data: { kind: t.kind, provider: t.provider, dueOn: t.dueOn, expiresOn: t.certificateExpiresOn } }));

// Who has not answered is only asked for while they still can.
async function surveysClosing({ owner, day }) {
  const surveys = await Survey.find({ owner, status: 'open', closesOn: day }).lean();
  return Promise.all(surveys.map(async (s) => {
    const [turnout, tally] = await Promise.all([day >= todayKey() && SurveyTurnout.findOne({ survey: s._id }).select('waiting').lean(), SurveyTally.findOne({ survey: s._id }).select('answers').lean()]);
    const waiting = turnout ? await User.find({ companyOwner: owner, employee: { $in: turnout.waiting }, status: 'active' }).distinct('_id') : [];
    return { employee: null, record: { kind: 'survey', id: s._id, label: s.title }, data: { closesOn: s.closesOn, answered: tally?.answers || 0, invited: s.invited }, people: { waiting } };
  }));
}

const notify = (to, title, message = '') => ({ action: 'notify', config: { to, title, message } });

module.exports = {
  triggers: [
    // It goes to whoever has to do it, so for a manager too it opens their own list.
    { ...TRAINING, link: '/portal?tab=training', key: 'growth.training.given', label: 'Training is given to somebody' },
    { ...TRAINING, key: 'growth.training.due', kind: 'date', label: 'Training has to be finished', find: ({ owner, day }) => rowsOf({ owner, status: { $in: ['planned', 'started'] }, dueOn: day }) },
    { ...TRAINING, key: 'growth.certificate.expires', kind: 'date', label: 'A certificate expires', fields: [...TRAINING.fields, { key: 'expiresOn', label: 'Expires on', type: 'date' }], find: ({ owner, day }) => rowsOf({ owner, status: 'confirmed', certificateExpiresOn: day }) },
    { ...SURVEY, key: 'growth.survey.opened', label: 'A staff survey opens', fields: [LAST_DAY], people: [{ key: 'audience', label: 'Everybody who is asked' }] },
    { ...SURVEY, link: '/hr?tab=surveys', roleLinks: Object.fromEntries(['project_manager', 'bd_manager', 'accountant', 'admin'].map((role) => [role, '/portal?tab=surveys'])), key: 'growth.survey.closes', kind: 'date', label: 'The last day of a staff survey', fields: [LAST_DAY, { key: 'answered', label: 'How many answered', type: 'number' }, { key: 'invited', label: 'How many were asked', type: 'number' }], people: [{ key: 'waiting', label: 'Who has not answered yet' }], find: surveysClosing },
  ],
  templates: [
    { key: 'grow-given', group: 'Training', name: 'New training', description: 'Tells the employee about training that HR or their manager planned for them.', trigger: { key: 'growth.training.given' }, steps: [notify(['employee'], 'New training for you: {{record}}', 'To finish by: {{dueOn}}. You find it under My training.')] },
    { key: 'grow-soon', group: 'Training', name: 'Training is due soon', description: 'Reminds the employee three days before.', trigger: { key: 'growth.training.due', config: { when: 'before', days: 3, time: '10:00' } }, steps: [notify(['employee'], 'Three days left: {{record}}', 'Mark it as finished under My training when you are done.')] },
    { key: 'grow-late', group: 'Training', name: 'Training is overdue', description: 'The day after, tells the employee and their manager.', trigger: { key: 'growth.training.due', config: { when: 'after', days: 1, time: '10:00' } }, steps: [notify(['employee'], 'Training is overdue: {{record}}', 'It was due on {{dueOn}}. Finish it, or talk to your manager about a new date.'), notify(['manager'], '{{employee.name}} has not finished {{record}}', 'It was due on {{dueOn}}.')] },
    { key: 'grow-certificate', group: 'Training', name: 'Certificate expires soon', description: 'Tells the employee, their manager and HR 30 days before.', trigger: { key: 'growth.certificate.expires', config: { when: 'before', days: 30, time: '10:00' } }, steps: [notify(['employee'], 'Your certificate expires on {{expiresOn}}: {{record}}', 'Ask for a renewal under My training if you still need it.'), notify(['manager', 'role:hr'], 'Certificate of {{employee.name}} expires on {{expiresOn}}', '{{record}}. Plan a renewal if it is still needed.')] },
    { key: 'grow-survey', group: 'Staff surveys', name: 'Survey is open', description: 'Asks everybody the survey is for to answer it.', trigger: { key: 'growth.survey.opened' }, steps: [notify(['person:audience'], 'Your opinion, please: {{record}}', 'It is anonymous. You can answer until {{closesOn}}.')] },
    { key: 'grow-survey-last', group: 'Staff surveys', name: 'Last day of a survey', description: 'Reminds only the people who have not answered yet.', trigger: { key: 'growth.survey.closes', config: { when: 'on', time: '10:00' } }, steps: [notify(['person:waiting'], 'Last day to answer: {{record}}', 'It is anonymous and takes a few minutes.')] },
    { key: 'grow-survey-closed', group: 'Staff surveys', name: 'Survey is closed', description: 'Tells HR the morning after the last day that the results are ready.', trigger: { key: 'growth.survey.closes', config: { when: 'after', days: 1, time: '09:30' } }, steps: [notify(['role:hr'], 'Survey closed: {{record}}', '{{answered}} of {{invited}} people answered. Results show from five answers on.')] },
  ],
};
