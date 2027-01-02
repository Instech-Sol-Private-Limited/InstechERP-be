// Company news, training and staff surveys. A survey goes out as its questions only: who answered and what was answered
// leave the ERP in no list.
const Employee = require('../../../models/Employee');
const News = require('../../../models/News');
const Survey = require('../../../models/Survey');
const Training = require('../../../models/Training');
const { MANAGER_ROLES } = require('../../roles');
const { writesNews } = require('../../hr/news');
const { canSeeSalaries, col, is, own, parts } = require('./kit');

const GROUP = 'People and HR';
const hr = is('hr');

module.exports = [
  {
    key: 'news', label: 'Company news', group: GROUP, model: News, days: 'publishedAt', see: writesNews, why: 'News is written in the ERP, because people are told about it.',
    columns: [col('title', 'Title'), col('body', 'Text'), col('departments', 'For departments'), col('endsOn', 'Last day'), col('pinned', 'Pinned'), col('mustConfirm', 'Has to be confirmed'), col('publishedAt', 'Published', 'time'), col('by', 'Written by')],
  },
  {
    key: 'training', label: 'Training', group: GROUP, model: Training, days: 'dueOn', see: is(...MANAGER_ROLES), why: 'Training is given in the ERP, because people are told about it.',
    scope: async (req) => (canSeeSalaries(req.user) ? own(req) : { ...own(req), employee: { $in: await Employee.find({ ...own(req), manager: req.user._id }).distinct('_id') } }),
    columns: [col('employee', 'Employee'), col('title', 'Training'), col('kind', 'Kind'), col('provider', 'Given by'), col('link', 'Link'), col('startOn', 'Start'), col('dueOn', 'Finish by'), col('status', 'Status'), col('finishedOn', 'Finished on'), col('confirmedOn', 'Confirmed on'), col('confirmedBy', 'Confirmed by'), col('certificateLink', 'Certificate'), col('certificateExpiresOn', 'Certificate expires'), col('cost', 'Cost', 'pay'), col('currency', 'Currency', 'pay')],
  },
  {
    key: 'surveys', label: 'Staff surveys', group: GROUP, model: Survey, days: 'closesOn', see: hr, why: 'A survey is written in the ERP. Its results stay there too, so that they stay anonymous.',
    columns: [col('title', 'Survey'), parts('questions', 'Questions', ['kind', 'text']), col('departments', 'For departments'), col('openedOn', 'Opened'), col('closesOn', 'Last day'), col('status', 'Status'), col('invited', 'People asked')],
  },
];
