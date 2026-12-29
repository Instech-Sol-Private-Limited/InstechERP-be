// What the Development department offers to automations. No prices and no client names.
const Project = require('../../models/Project');
const Release = require('../../models/Release');
const { describeRelease } = require('../../utils/development/events');

const text = (key, label) => ({ key, label, type: 'text' });
const date = (key, label) => ({ key, label, type: 'date' });
const choice = (key, label, options) => ({ key, label, type: 'choice', options: options.map(([value, name]) => ({ value, label: name })) });

const MANAGERS = { key: 'projectManagers', label: "The project's managers" };
const page = (tab) => ({ about: 'none', link: `/development?tab=${tab}`, portalLink: `/development?tab=${tab}`, roleLinks: { hr: '', accountant: '', bd_manager: '' } });
const REVIEW = { ...page('reviews'), group: 'Code reviews', recordLabel: 'Review', people: [{ key: 'author', label: 'Whoever wrote the code' }, { key: 'reviewer', label: 'Whoever reviews it' }, MANAGERS], fields: [text('project', 'Project')] };
const BUG = {
  ...page('bugs'), group: 'Bugs', recordLabel: 'Bug', people: [{ key: 'reporter', label: 'Whoever reported it' }, MANAGERS],
  fields: [text('project', 'Project'), choice('severity', 'How bad it is', [['critical', 'Critical'], ['major', 'Major'], ['minor', 'Minor'], ['trivial', 'Trivial']]), choice('foundBy', 'Found by', [['testing', 'Testing'], ['team', 'The team'], ['client', 'The client'], ['live', 'Visitors of the live site']])],
};
const RELEASE = { ...page('releases'), group: 'Releases', recordLabel: 'Release', people: [{ key: 'preparer', label: 'Whoever prepared it' }, MANAGERS], fields: [text('project', 'Project'), choice('kind', 'Kind', [['planned', 'Planned'], ['hotfix', 'Hotfix']]), date('plannedFor', 'Planned for')] };

module.exports = {
  triggers: [
    { ...REVIEW, key: 'dev.review.requested', label: 'A code review is asked for', fields: [...REVIEW.fields, date('answerBy', 'Answer by')] },
    { ...REVIEW, key: 'dev.review.changes', label: 'A reviewer asks for changes', fields: [...REVIEW.fields, text('note', 'What has to change')] },
    { ...REVIEW, key: 'dev.review.approved', label: 'A code review is approved' },
    { ...BUG, key: 'dev.bug.reported', label: 'A bug is reported' },
    { ...BUG, key: 'dev.bug.passed', label: 'A second test finds a bug fixed' },
    { ...BUG, key: 'dev.bug.failed', label: 'A second test finds a bug is still there', fields: [...BUG.fields, text('note', 'What still goes wrong')] },
    { ...RELEASE, key: 'dev.release.waiting', label: 'A release needs approval' },
    { ...RELEASE, key: 'dev.release.approved', label: 'A release is approved' },
    { ...RELEASE, key: 'dev.release.returned', label: 'A release is sent back', fields: [...RELEASE.fields, text('note', 'Why')] },
    { ...RELEASE, key: 'dev.release.live', label: 'A release goes live' },
    { ...RELEASE, key: 'dev.release.problem', label: 'A release causes a problem', fields: [...RELEASE.fields, text('problem', 'What went wrong')] },
    { ...RELEASE, key: 'dev.release.solved', label: 'A release problem is solved' },
    {
      ...RELEASE, key: 'dev.release.day', kind: 'date', label: 'A release is planned',
      find: async ({ owner, day }) => {
        const releases = await Release.find({ owner, plannedFor: day, status: { $ne: 'live' } }).lean();
        const projects = await Project.find({ _id: { $in: releases.map((r) => r.project) }, status: 'active' }).select('name projectManagers').lean();
        return releases.flatMap((r) => { const project = projects.find((p) => String(p._id) === String(r.project)); return project ? [describeRelease(r, project)] : []; });
      },
    },
  ],
  templates: [
    {
      key: 'dev-review', group: 'Code reviews', name: 'Tell the reviewer', description: 'Notifies whoever is asked to review code.',
      trigger: { key: 'dev.review.requested' },
      steps: [{ action: 'notify', config: { to: ['person:reviewer'], title: 'Please review: {{record}}', message: 'Project: {{project}}. Asked by {{actor}}. Answer by {{answerBy}}.' } }],
    },
    {
      key: 'dev-changes', group: 'Code reviews', name: 'Code needs changes', description: 'Tells the developer what the reviewer wants changed.',
      trigger: { key: 'dev.review.changes' },
      steps: [{ action: 'notify', config: { to: ['person:author'], title: 'Please change your code: {{record}}', message: '{{note}}' } }],
    },
    {
      key: 'dev-approved', group: 'Code reviews', name: 'Code is approved', description: 'Tells the developer that they can go on.',
      trigger: { key: 'dev.review.approved' },
      steps: [{ action: 'notify', config: { to: ['person:author'], title: 'Your code is approved: {{record}}', message: 'Approved by {{actor}}. You can hand in the task.' } }],
    },
    {
      key: 'dev-critical', group: 'Bugs', name: 'Critical bug', description: 'Gives the project managers a task for today and tells the Operations Manager.',
      trigger: { key: 'dev.bug.reported' },
      conditions: [{ field: 'severity', op: 'is', value: 'critical' }],
      steps: [
        { action: 'task', config: { to: ['person:projectManagers'], title: 'Plan the critical bug: {{record}}', details: 'Project: {{project}}. Reported by {{actor}}. Choose who fixes it.', dueInDays: 0 } },
        { action: 'notify', config: { to: ['role:operations_manager'], title: 'Critical bug on {{project}}', message: '{{record}}' } },
      ],
    },
    {
      key: 'dev-release', group: 'Releases', name: 'Release needs approval', description: 'Tells the project managers as soon as one is waiting.',
      trigger: { key: 'dev.release.waiting' },
      steps: [{ action: 'notify', config: { to: ['person:projectManagers'], title: 'Release to approve: {{record}}', message: 'Prepared by {{actor}}. Planned for {{plannedFor}}.' } }],
    },
    {
      key: 'dev-go', group: 'Releases', name: 'Release is approved', description: 'Tells whoever prepared it that it can go live.',
      trigger: { key: 'dev.release.approved' },
      steps: [{ action: 'notify', config: { to: ['person:preparer'], title: 'Approved: {{record}}', message: 'It can go live. Planned for {{plannedFor}}.' } }],
    },
    {
      key: 'dev-problem', group: 'Releases', name: 'Release caused a problem', description: 'Tells the managers at once, and asks for a look back once it is quiet.',
      trigger: { key: 'dev.release.problem' },
      steps: [
        { action: 'notify', config: { to: ['person:projectManagers', 'role:operations_manager'], title: 'Problem after {{record}}', message: '{{problem}}' } },
        { action: 'task', config: { to: ['person:projectManagers'], title: 'Look back at the problem with {{record}}', details: 'Ask what made it possible, not who did it. Write it down under Technical notes, so it does not happen again.', dueInDays: 3 } },
      ],
    },
    {
      key: 'dev-daily', group: 'Time', name: 'Daily update reminder', description: 'Reminds developers every working day to write their update.',
      trigger: { key: 'schedule', config: { every: 'weekday', time: '10:00' } },
      steps: [{ action: 'notify', config: { to: ['role:developer'], title: 'Write your daily update', message: 'It takes a minute. Open Development, then Today.' } }],
    },
  ],
};
