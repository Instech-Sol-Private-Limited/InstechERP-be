// The numbers and names in the policies. A policy says {{leave.annual}}, and the figure comes from the ERP's own
// settings, so a policy and the ERP never say different things. What the ERP does not know is asked once under
// Policies, Company rules; until then a suggestion is used and marked as one. A fact without a suggestion stays open,
// and a policy that needs it cannot be published.
const AttendanceSetting = require('../../models/AttendanceSetting');
const PolicySetting = require('../../models/PolicySetting');
const SecuritySetting = require('../../models/SecuritySetting');
const Shift = require('../../models/Shift');
const { settingsFor } = require('../accounts/settings');
const { flowFor } = require('../approvals');
const { allowanceFor } = require('../leave');
const { companyFor } = require('../mail/records');
const { shiftLength } = require('../shifts');
const { fail } = require('./access');

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHOPS = 'The Shops and Establishments Ordinance 1969, which applies in Islamabad';
const DORA = 'DORA, a long-running study of software teams';
const USUAL = 'Usual for a company of this size';
const sentence = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '');
const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;

// Monday first. A run of three days or more is written as "Monday to Friday".
function daysText(days) {
  const week = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d));
  const order = week.map((d) => (d + 6) % 7);
  const run = order.length > 2 && order.every((d, i) => !i || d === order[i - 1] + 1);
  return run ? `${DAYS[week[0]]} to ${DAYS[week.at(-1)]}` : sentence(week.map((d) => DAYS[d]));
}
const length = (minutes) => [Math.floor(minutes / 60) && `${Math.floor(minutes / 60)} hour${minutes < 120 ? '' : 's'}`, minutes % 60 && `${minutes % 60} minutes`].filter(Boolean).join(' and ');
const shiftText = (s) => `${daysText(s.workingDays)}, ${s.kind === 'flexible' ? `${length(s.workMinutes)} a day at times you agree with your manager` : `${s.startTime} to ${s.endTime}`}`;
const shiftLines = (shifts) => (shifts.length === 1 ? shiftText(shifts[0]) : shifts.map((s) => `${s.name}: ${shiftText(s)}`).join('\n- '));
function graceText(shifts) {
  shifts = shifts.filter((s) => s.kind !== 'flexible'); // eslint-disable-line no-param-reassign
  if (!shifts.length) return '';
  const say = (s) => `${s.graceMinutes} minutes`;
  return new Set(shifts.map((s) => s.graceMinutes)).size === 1 ? say(shifts[0]) : sentence(shifts.map((s) => `${say(s)} for ${s.name}`));
}

// "13:30 to 14:30 for Day Shift and 23:00 to 00:00 for Night Shift". Empty when no shift has a break.
function breakText(shifts) {
  const say = (s) => (s.breakStart && s.breakEnd ? `${s.breakStart} to ${s.breakEnd}` : s.breakMinutes ? length(s.breakMinutes) : '');
  const rows = shifts.filter(say);
  return new Set(rows.map(say)).size === 1 && rows.length === shifts.length ? say(rows[0]) : sentence(rows.map((s) => `${say(s)} for ${s.name}`));
}
// The fallbacks are the rules in Hik-Connect on 1 January 2027, until the ERP has settings of its own for them.
const overtimeText = ({ overtimeAfterMinutes: from = 120 }) => (from === null ? 'The ERP does not count overtime by itself. Your manager writes it down for Accounts.' : `Overtime counts when you work at least ${length(from) || 'a minute'} longer than your shift. Work before your shift or on a day off is counted only when it was agreed in writing.`);
// Nine hours a day is the legal limit, so a longer shift needs the person's own wish and pay for the hours on top.
function longShiftText(shifts) {
  const names = shifts.filter((s) => shiftLength(s) > 9 * 60).map((s) => s.name);
  return names.length ? ` A shift of more than 9 hours (${sentence(names)}) is worked only by somebody who asked for it, and it is agreed in writing. They can go back to a normal shift whenever they want. The hours above 9 a day are paid as overtime.` : '';
}
const noCheckInText = ({ noRecordAbsent: absent }) => (absent ? 'A working day without a check-in and without leave counts as absent until a correction is approved.' : 'When you miss a working day without leave, HR records it as absent.');
const noCheckOutText = ({ missingCheckOutAbsent: absent }) => (absent ? 'A day without a check-out counts as absent until a correction is approved.' : 'If you forgot to check out, ask for a correction the next day.');

const STEP = { manager: 'your manager', hr: 'HR', accounts: 'Accounts', operations: 'the Operations Manager' };
const stepsText = (stages) => stages.map((s) => STEP[s]).join(', then ');
const TWO_STEP = { everybody: 'required for everybody', staff: 'required for every staff login and recommended for everybody else', nobody: 'recommended for everybody' };

// Read from the settings. An empty result means it has not been set yet.
const KNOWN = [
  ['company.name', 'Company name', '/accounts?tab=settings', (c) => c.company.name],
  ['work.shifts', 'Working days and hours', '/hr?tab=shifts', (c) => c.shifts.length && shiftLines(c.shifts)],
  ['work.grace', 'How late somebody can come before it counts as late', '/hr?tab=shifts', (c) => c.shifts.length && graceText(c.shifts)],
  ['work.early', 'Leaving early counts from, minutes before the end', '/hr?tab=shifts', (c) => length(c.office.earlyLeaveMinutes ?? 10) || '0 minutes'],
  ['work.noCheckIn', 'A day without a check-in', '/hr?tab=shifts', (c) => noCheckInText(c.office)],
  ['work.noCheckOut', 'A day without a check-out', '/hr?tab=shifts', (c) => noCheckOutText(c.office)],
  ['work.overtimeFrom', 'When overtime counts', '/hr?tab=shifts', (c) => overtimeText(c.office) + longShiftText(c.shifts)],
  ['fix.days', 'Days back an attendance correction can go', '/hr?tab=corrections', (c) => c.office.correctionDays],
  ['fix.limit', 'Corrections a month', '/hr?tab=corrections', (c) => (c.office.correctionLimit ? `up to ${c.office.correctionLimit}` : 'as many as needed')],
  ['steps.leave', 'Who answers a leave request', '/settings', (c) => stepsText(c.flow.leave)],
  ['steps.expense', 'Who approves an expense', '/settings', (c) => stepsText(c.flow.expense)],
  ['steps.attendance', 'Who approves a correction', '/settings', (c) => stepsText(c.flow.attendance)],
  ['steps.payroll', 'Who answers a question about a salary', '/settings', (c) => stepsText(c.flow.payroll)],
  ['pay.day', 'Salaries are paid by', '/accounts?tab=settings', (c) => `the ${ordinal(c.accounts.payday)} of the next month`],
  ['exit.notice', 'Notice after probation, in days', '/accounts?tab=settings', (c) => c.accounts.noticeDays],
  ['exit.covers', 'What the final settlement covers', '/accounts?tab=settings', (c) => sentence(['your salary up to the last day', c.accounts.leaveDays > 0 && 'annual leave you did not use', c.accounts.gratuity && 'gratuity'].filter(Boolean))],
  ['security.twoStep', 'Two-step sign-in', '/settings', (c) => TWO_STEP[c.security?.twoStepFor || 'nobody']],
];

// `start` is an answer that still has [gaps]: it stays open until they are filled in.
// Asked once. `most` is the highest number; without it the answer is text. `saves` belongs to a setting of the ERP.
const ASKED = [
  { key: 'leave.annual', group: 'Leave', label: 'Annual leave, days a year', most: 60, suggest: '14', why: SHOPS, saves: 'annual' },
  { key: 'leave.casual', group: 'Leave', label: 'Casual leave, days a year', most: 60, suggest: '10', why: SHOPS, saves: 'casual' },
  { key: 'leave.sick', group: 'Leave', label: 'Sick leave, days a year', most: 60, suggest: '8', why: SHOPS, saves: 'sick' },
  { key: 'leave.after', group: 'Leave', label: 'Annual leave starts after, months of service', most: 24, suggest: '12', why: SHOPS },
  { key: 'leave.ahead', group: 'Leave', label: 'Ask for planned leave, days before', most: 60, suggest: '7', why: USUAL },
  { key: 'leave.note', group: 'Leave', label: 'Medical note needed after, days in a row', most: 14, suggest: '2', why: USUAL },
  { key: 'leave.holidays', group: 'Leave', label: 'Paid public holidays, days a year', most: 30, suggest: '10', why: SHOPS },
  { key: 'leave.family', group: 'Leave', label: 'Leave after a death in the close family, days', most: 30, suggest: '3', why: USUAL },
  { key: 'work.break', group: 'Attendance', label: 'Break in a working day', href: '/hr?tab=shifts', read: (c) => breakText(c.shifts), suggest: 'one hour in the middle of the shift', why: `${SHOPS}, asks for an hour after six hours of work at the latest` },
  { key: 'work.lates', group: 'Attendance', label: 'Late arrivals in a month that lead to a talk', most: 31, suggest: '3', why: USUAL },
  { key: 'work.absent', group: 'Attendance', label: 'Working days absent without a word that count as serious', most: 30, suggest: '3', why: USUAL },
  { key: 'work.overtime', group: 'Attendance', label: 'Approved overtime is paid at', suggest: 'twice the normal hourly pay', why: SHOPS },
  { key: 'join.probation', group: 'Joining and leaving', label: 'Probation, months', most: 12, suggest: '3', why: 'The standard in the ERP for a job offer' },
  { key: 'join.longer', group: 'Joining and leaving', label: 'Probation can be extended once by, months', most: 12, suggest: '3', why: USUAL },
  { key: 'join.notice', group: 'Joining and leaving', label: 'Notice during probation, days', most: 90, suggest: '7', why: USUAL },
  { key: 'exit.paid', group: 'Joining and leaving', label: 'Final settlement paid within, working days', most: 60, suggest: '2', why: `${SHOPS}, says before the end of the second working day` },
  { key: 'hire.answer', group: 'Joining and leaving', label: 'Everybody interviewed gets an answer within, days', most: 60, suggest: '14', why: USUAL },
  { key: 'hire.keep', group: 'Joining and leaving', label: 'Details of candidates who were not hired are kept, months', most: 60, suggest: '12', why: USUAL },
  { key: 'pay.review', group: 'Pay and performance', label: 'Salaries are looked at every, months', most: 36, suggest: '12', why: USUAL },
  { key: 'perform.plan', group: 'Pay and performance', label: 'Time to improve after a written plan, days', most: 180, suggest: '30', why: USUAL },
  { key: 'pay.claim', group: 'Pay and performance', label: 'Hand in an expense within, days', most: 180, suggest: '30', why: USUAL },
  { key: 'plan.wip', group: 'Productivity and growth', label: 'Tasks one person works on at the same time', most: 10, suggest: '2', why: `${DORA}, advises a low limit; the number is a starting point` },
  { key: 'plan.size', group: 'Productivity and growth', label: 'Longest task before it is split, working days', most: 20, suggest: '3', why: `${DORA}, advises a few days at most` },
  { key: 'plan.focus', group: 'Productivity and growth', label: 'Time a day without meetings', suggest: 'two hours', why: 'A starting point, to be tried out' },
  { key: 'own.review', group: 'Productivity and growth', label: 'Lessons of a serious problem written down within, working days', most: 30, suggest: '5', why: 'A starting point, to be tried out' },
  { key: 'lead.oneToOne', group: 'Productivity and growth', label: 'How often managers talk with each person', suggest: 'every week, for 15 to 30 minutes', why: 'Gallup found that short and frequent talks work best' },
  { key: 'grow.talk', group: 'Productivity and growth', label: 'Career talks every, months', most: 24, suggest: '6', why: 'A starting point, to be tried out' },
  { key: 'grow.proof', group: 'Productivity and growth', label: 'Working at the next level before a promotion, months', most: 24, suggest: '6', why: 'From a career framework that a software company published on LeadDev' },
  { key: 'learn.hours', group: 'Productivity and growth', label: 'Learning in working time, hours a month', most: 40, suggest: '4', why: 'A starting point, to be tried out' },
  { key: 'learn.budget', group: 'Productivity and growth', label: 'Budget for courses', suggest: 'agreed for each course', why: 'An amount for each person a year is clearer, if you can set one' },
  { key: 'conduct.gift', group: 'Conduct and contact', label: 'Largest gift somebody may accept', suggest: 'PKR 5,000', why: USUAL },
  { key: 'conduct.answer', group: 'Conduct and contact', label: 'First answer to a complaint within, working days', most: 30, suggest: '3', why: USUAL },
  { key: 'contact.hr', group: 'Conduct and contact', label: 'Email of HR', suggest: 'hr@instechsol.com', why: 'From the careers page on instechsol.com' },
  { key: 'contact.committee', group: 'Conduct and contact', label: 'Harassment committee, three names with phone numbers', long: true, start: 'Nadir [phone number], Zain [phone number] and Qanitah [phone number]', why: 'Put the numbers in place of the brackets. The law asks for three members: one from senior management, one senior employee, and at least one woman' },
];
const LABELS = Object.fromEntries([...KNOWN.map(([key, label]) => [key, label]), ...ASKED.map((a) => [a.key, a.label])]);
const TOKEN = /\{\{\s*([\w.]+)\s*\}\}/g;

// [{ key, label, value, from: 'erp' | 'answer' | 'suggested' | 'open', ... }], in the order of the lists above.
async function factsFor(owner) {
  const [company, shifts, office, flow, accounts, security, allowance, setting] = await Promise.all([
    companyFor(owner), Shift.find({ owner }).sort('-isDefault name').lean(), AttendanceSetting.findOne({ owner }).then((s) => s || new AttendanceSetting({ owner })),
    flowFor(owner), settingsFor(owner), SecuritySetting.findOne({ owner }).lean(), allowanceFor(owner), PolicySetting.findOne({ owner }).lean(),
  ]);
  const known = { company, shifts, office, flow, accounts, security };
  return [
    ...KNOWN.map(([key, label, href, read]) => {
      const value = read(known);
      const set = value !== undefined && value !== null && value !== '' && value !== false && !(value === 0 && key.startsWith('work.'));
      return { key, label, href, value: set ? String(value) : '', from: set ? 'erp' : 'open' };
    }),
    ...ASKED.map(({ saves, read, href, ...a }) => {
      const set = read?.(known);
      if (set) return { key: a.key, label: a.label, href, value: set, from: 'erp' };
      const answer = saves ? allowance[saves] : setting?.answers.find((x) => x.key === a.key)?.value;
      const given = answer !== null && answer !== undefined && answer !== '';
      return { ...a, value: given ? String(answer) : a.suggest || a.start || '', from: given ? 'answer' : a.suggest ? 'suggested' : 'open' };
    }),
  ];
}

// { [key]: value } of what the company itself set or answered. Contracts use these and never a suggestion.
const settled = (facts) => Object.fromEntries(facts.filter((f) => ['erp', 'answer'].includes(f.from)).map((f) => [f.key, f.value]));

const usedIn = (content) => [...new Set([...`${content.title}\n${content.summary}\n${content.body}`.matchAll(TOKEN)].map((m) => m[1]))];
// What people read, with the facts put in. An open one stays visible in [square brackets].
function write(content, facts) {
  const by = new Map(facts.map((f) => [f.key, f]));
  const put = (text) => String(text || '').replace(TOKEN, (all, key) => (by.has(key) ? by.get(key).value || `[${by.get(key).label}]` : all));
  return { title: put(content.title), summary: put(content.summary), body: put(content.body), facts: usedIn(content).filter((k) => by.has(k)).map((k) => by.get(k)) };
}

function checkFacts(content) {
  const wrong = usedIn(content).find((key) => !LABELS[key]);
  if (wrong) throw fail(400, `{{${wrong}}} is not one of the company rules. Write the text itself instead.`);
  if (/\{\{|\}\}/.test(`${content.title}\n${content.summary}\n${content.body}`.replace(TOKEN, ''))) throw fail(400, 'One of the {{rules}} in the text is not complete.');
}

// What has changed since a policy was published.
const changedSince = (published, facts) => (published || []).flatMap((was) => {
  const now = facts.find((f) => f.key === was.key);
  return now?.value && now.value !== was.value ? [{ key: was.key, label: now.label, was: was.value, now: now.value }] : [];
});

async function saveAnswers(owner, user, body) {
  const given = ASKED.filter((a) => body?.[a.key] !== undefined).map((a) => ({ ...a, value: String(body[a.key] ?? '').trim() })).map((a) => (a.value === a.start ? { ...a, value: '' } : a));
  for (const a of given) {
    if (a.value && a.most && !(/^\d{1,3}$/.test(a.value) && Number(a.value) <= a.most)) throw fail(400, `${a.label}: enter a whole number up to ${a.most}.`);
    if (/[[\]{}]/.test(a.value)) throw fail(400, `${a.label}: replace what is in brackets, and leave the brackets out.`);
    if (a.value.length > 600) throw fail(400, `${a.label}: keep it shorter.`);
  }
  const leave = given.filter((a) => a.saves);
  if (leave.length) {
    const office = (await AttendanceSetting.findOne({ owner })) || new AttendanceSetting({ owner });
    leave.forEach((a) => office.set(`leave.${a.saves}`, a.value === '' ? null : Number(a.value)));
    await office.set({ updatedBy: user._id }).save();
  }
  const setting = (await PolicySetting.findOne({ owner })) || new PolicySetting({ owner });
  const rest = given.filter((a) => !a.saves);
  const kept = setting.answers.filter((x) => !rest.some((a) => a.key === x.key)).map(({ key, value }) => ({ key, value }));
  setting.set({ answers: [...kept, ...rest.filter((a) => a.value).map(({ key, value }) => ({ key, value }))], updatedBy: user._id });
  await setting.save();
  return factsFor(owner);
}

module.exports = { changedSince, checkFacts, daysText, factsFor, saveAnswers, settled, shiftText, write };
