// Three separate things. The RANK follows the job, the SUIT (the card of the month) follows this month's points, the LEVEL counts everything ever earned.
const RANKS = ['Trainee', 'Associate', 'Senior', 'Manager', 'Leadership'];
const SUITS = ['White', 'Silver', 'Gold', 'Emerald', 'Black']; // the card of the month
// What the points are made of. The most each part gives in a month depends on the rank, and always adds up to 100.
const PARTS = ['Productivity', 'Quality', 'Skills learned', 'Team contribution', 'Attendance'];
const ATTENDANCE = 4;
const WEIGHTS = [[20, 15, 30, 10, 25], [35, 20, 15, 10, 20], [30, 25, 10, 20, 15], [35, 20, 5, 25, 15], [45, 20, 5, 25, 5]];
const CUT = [25, 50, 75, 95];
const TEAM_GOAL = 12;
const LEVEL = 100; // points for one level
const PER_MONTH = 25; // for every full month at the company

// rule: [part, points]
const RULES = {
  task: [0, 3], due: [0, 1], deal: [0, 4], lead: [0, 2], mile: [0, 4], company: [0, 6], quest: [0, 2],
  first: [1, 2], bug: [1, 2], found: [1, 1], kpi: [1, 8],
  skill: [2, 8], course: [2, 6],
  teach: [3, 4], review: [3, 1], answer: [3, 1], thanks: [3, 1], team: [3, 2],
};
const POINTS = Object.fromEntries(Object.entries(RULES).map(([k, [, n]]) => [k, n]));

// The goal of the week: [which work counts, how much of it, the part its points go to].
const questFor = (role) => {
  if (['bd', 'bd_manager'].includes(role)) return ['lead', 2, 0];
  if (['developer', 'employee', null, undefined].includes(role)) return ['task', 3, 0];
  return ['answer', 5, 3];
};

function rankOf({ role, employee }) {
  const job = employee?.designation || '';
  if (['superadmin', 'operations_manager'].includes(role) || /\b(chief|founder|co-?founder|ceo|coo|cto|cfo|cmo|director|president)\b/i.test(job)) return 4;
  if (['admin', 'project_manager', 'bd_manager'].includes(role) || /\b(manager|head)\b/i.test(job)) return 3;
  if (/\b(intern|internee|trainee|apprentice)\b/i.test(`${job} ${employee?.employmentType || ''}`)) return 0;
  if (/\b(senior|sr|lead|principal)\b/i.test(job)) return 2;
  return 1;
}

// The CRAFT follows the designation: it decides the colour, the emblem and the landscape of the card. The first match counts.
const CRAFTS = [
  ['launch', /founder|\bceo\b|chief executive/],
  ['command', /operations|\bcoo\b|\bdirector\b/],
  ['test', /\bqa\b|\btest(er|ing)?\b|quality/],
  ['shop', /shopify|e-?commerce|store/],
  ['words', /writer|copywrit|proposal/],
  ['site', /wordpress|\bcms\b|webflow|\bwix\b|content/],
  ['mobile', /mobile|android|\bios\b|flutter|react native/],
  ['ai', /\bai\b|machine learning|\bml\b|data scien/],
  ['cloud', /devops|cloud|system admin|network/],
  ['front', /front-?\s?end/],
  ['server', /back-?\s?end|database/],
  ['art', /graphic|illustrat|video|motion|animat/],
  ['design', /design|\bu[ix]\b/],
  ['search', /\bseo\b|lead gen|marketing|research/],
  ['chart', /analyst|analytics/],
  ['plan', /project|scrum|product (manager|owner)|delivery/],
  ['deal', /\bbd\b|business dev|sales|client/],
  ['people', /\bhr\b|human res|recruit|talent|people/],
  ['money', /account|financ|payroll|book-?keep|\bcfo\b/],
  ['office', /office|admin|support|assistant|reception|driver|guard|kitchen|clean/],
  ['code', /develop|engineer|program|software|\btech|full-?\s?stack|\bcto\b|\bintern/],
];
const BY_ROLE = { superadmin: 'launch', operations_manager: 'command', project_manager: 'plan', bd_manager: 'deal', bd: 'deal', hr: 'people', accountant: 'money', admin: 'office', developer: 'code' };
const craftOf = ({ role, job, department }) => {
  const match = (text) => CRAFTS.find(([, words]) => words.test(String(text || '').toLowerCase()))?.[0];
  // Somebody in Operations is not yet its manager.
  return match(job) || BY_ROLE[role] || (match(department) || 'office').replace('command', 'office');
};

const suitFor = (total, cut) => cut.filter((c) => total >= c).length;
const levelFor = (points) => 1 + Math.floor(points / LEVEL);

module.exports = { RANKS, SUITS, PARTS, ATTENDANCE, WEIGHTS, CUT, TEAM_GOAL, PER_MONTH, RULES, POINTS, questFor, rankOf, craftOf, suitFor, levelFor };
