// What "Ask AI" can look up. Every item is a page of the ERP that is read with the sign-in of the person who asks, so the
// answer can never hold more than that person can open. Nothing here changes a record.
const { hasFullAccess, isPortalRole } = require('../roles');

// [key, what it holds, address, who, { salary: only when salaries are allowed, only: fields, id: needs a record, pick: takes that record out of the list and gives it in full }]
const HR = ['hr'];
const MONEY = ['admin', 'accountant'];
const ACCOUNTS = ['accountant'];
const DELIVERY = ['admin', 'project_manager'];
const PROJECTS = [...DELIVERY, 'bd_manager', 'bd'];
const DEV = [...DELIVERY, 'developer'];
const BD_LEADS = ['admin', 'bd_manager'];
const BD = [...BD_LEADS, 'bd'];
const EVERYBODY = null;
const PERSON = 'employeeName designation department status employmentType dateOfJoining probationEndsOn lastWorkingDay workLocation manager name'.split(' ');
const LOOKUPS = [
  ['my_tasks', 'The open to-do list of the person', '/tasks', EVERYBODY],
  ['my_day', 'Own shift, attendance today, leave days taken this year', '/portal', 'linked'],
  ['my_work', 'Own projects, project tasks and logged hours', '/portal/work', 'linked'],
  ['my_leaves', 'Own leave requests', '/portal/leaves', 'linked'],
  ['my_timesheet', 'Own attendance this month', '/portal/timesheet', 'linked'],
  ['my_requests', 'Own requests to HR and Accounts', '/portal/requests', 'linked', { salary: true }],
  ['my_payslips', 'Own payslips', '/portal/payslips', 'linked', { salary: true }],
  ['my_documents', 'Documents HR sent to the person or asked for', '/my-documents', 'linked'],
  ['my_policies', 'The company policies this person has to follow: title, summary and whether they confirmed it. Read the right one with my_policy before you answer a question about a rule', '/policies/mine', 'linked', { only: ['_id', 'title', 'category', 'summary', 'mustConfirm', 'confirmedAt', 'confirmBy'] }],
  ['my_policy', 'The full text of one of those policies', '/policies/mine', 'linked', { id: true, pick: true }],
  ['news', 'Company news for this person', '/news', EVERYBODY],
  ['my_training', 'Own training: what to finish by when, and what was learned', '/training/mine', 'linked'],
  ['meetings', 'Meetings with the founder', '/meetings', ['admin', 'hr', 'accountant', 'project_manager', 'bd_manager', 'bd']],
  ['approvals', 'What waits for an approval', '/approvals', ['admin', 'hr', 'accountant', 'project_manager', 'bd_manager'], { salary: true }],
  ['reports_and_requests', 'Reports, problems and decisions between managers', '/management', ['admin', 'hr', 'accountant', 'project_manager', 'bd_manager']],
  ['documents', 'Letters, contracts and files by name, status and date; not their text', '/documents', ['admin', 'hr', 'accountant', 'project_manager', 'bd_manager', 'bd']],
  ['employees', 'Everybody in the company: job, department, manager, joining date', '/employees', ['admin', 'hr', 'accountant', 'project_manager'], { only: PERSON }],
  ['attendance', 'Attendance of everybody this month', '/attendance', ['admin', ...HR]],
  ['leaves', 'Leave requests of everybody', '/leaves', ['admin', ...HR]],
  ['leave_balances', 'Leave days that are left, for everybody', '/leaves/balances', ['admin', ...HR]],
  ['hr_attention', 'What HR has to look at', '/hr/attention', HR],
  ['hr_figures', 'KPIs of HR', '/hr/figures', HR],
  ['recruitment', 'Job openings and candidates', '/recruitment', ['hr', 'accountant', 'project_manager', 'bd_manager']],
  ['joining_and_leaving', 'Onboarding and offboarding steps', '/journeys', HR],
  ['probation', 'Whose probation ends', '/journeys/probation', HR],
  ['employee_requests', 'Requests between HR and employees', '/requests/desk/hr', HR],
  ['policies', 'Company policies', '/policies', HR],
  ['team_performance', 'KPIs of the team this month', '/team', ['hr', 'accountant', 'project_manager', 'bd_manager']],
  ['training', 'Training of the team, or of everybody for HR: given, asked for, finished', '/training', ['hr', 'accountant', 'project_manager', 'bd_manager']],
  ['surveys', 'Staff surveys: questions, dates and how many people answered, never what they answered', '/surveys', HR],
  ['projects', 'All projects: status, deadline, progress, next milestone', '/delivery/projects', PROJECTS],
  ['project', 'One project with its plan, tasks, milestones, updates and scope changes', '/delivery/projects/:id', PROJECTS, { id: true }],
  ['projects_attention', 'What is late or waits in projects', '/delivery/overview', DELIVERY],
  ['milestones', 'Milestones of every project with dates and payments', '/delivery/projects/milestones', PROJECTS],
  ['scope_changes', 'Scope changes', '/delivery/changes', DELIVERY],
  ['support_tickets', 'Client support: tickets of delivered projects with what is late, support plans and hours used this month', '/support', [...PROJECTS, 'developer']],
  ['workload', 'How busy each developer is', '/delivery/workload', DELIVERY],
  ['project_figures', 'KPIs of projects', '/delivery/figures', DELIVERY],
  ['time_logs', 'Hours logged on projects', '/project-manager/time-logs', DELIVERY],
  ['project_notes', 'Notes and questions between BD and project managers', '/notes', PROJECTS],
  ['development_today', 'What developers finished, plan and are blocked by today', '/development/today', DEV],
  ['scrum_board', 'Sprints and tasks on the board', '/development/board', DEV],
  ['code_reviews', 'Code reviews', '/development/reviews', DEV],
  ['bugs', 'Bugs', '/development/bugs', DEV],
  ['testing', 'Test cases and runs', '/development/testing', DEV],
  ['releases', 'Releases', '/development/releases', DEV],
  ['skills', 'Skills of the developers', '/development/skills', DEV],
  ['development_figures', 'KPIs of development', '/development/figures', DELIVERY],
  ['bd_today', 'What BD has to do today', '/bd/today', BD],
  ['leads', 'Leads and follow-ups', '/bd/leads', BD],
  ['proposals', 'Upwork proposals in the daily log', '/bd/proposals', BD],
  ['fiverr', 'Fiverr this month: offers sent, buyers who wrote or ordered', '/bd/fiverr', BD],
  ['outreach', 'Outreach on LinkedIn, by phone and by email: who to contact today and the results of the month', '/bd/prospects', BD],
  ['handovers', 'Won projects on their way to a project manager', '/bd/handovers', BD],
  ['bd_figures', 'Results of BD this month', '/bd/figures', BD_LEADS],
  ['connects', 'Upwork connects bought', '/bd/connects', [...BD, 'accountant']],
  ['incentives', 'BD incentives', '/bd/incentives', ['bd_manager', 'bd', 'accountant']],
  ['accounts_overview', 'Cash, runway, what comes in and goes out, result of the month', '/accounts/overview', ACCOUNTS],
  ['invoices', 'Invoices to clients', '/accounts/invoices', ACCOUNTS],
  ['client_payments', 'Payments of clients that Accounts has to confirm', '/bd/payments', ACCOUNTS],
  ['payments', 'The latest payments received', '/payments', MONEY],
  ['bills', 'Bills of suppliers, and bills or expenses worth a second look', '/accounts/bills', ACCOUNTS],
  ['bank_and_cash', 'Balance of each account, and until when its bank statement is checked', '/accounts/cash', ACCOUNTS],
  ['balance_sheet', 'Balance sheet, now and a month before', '/accounts/balance', ACCOUNTS],
  ['company_loans', 'Money the company borrowed', '/accounts/borrowing', ACCOUNTS],
  ['taxes', 'Tax deposits and dates', '/accounts/taxes', ACCOUNTS],
  ['expenses', 'The latest expenses', '/expenses', [...MONEY, 'hr']],
  ['income_and_costs', 'Income, expenses and profit for each month', '/reports/enterprise', MONEY],
  ['salaries', 'Salaries of this month', '/payrolls', ['hr', 'accountant'], { salary: true }],
  ['staff_loans', 'Advances and loans to employees', '/accounts/loans', ACCOUNTS, { salary: true }],
  ['operations', 'What Operations has to look at, and its figures', '/operations', ['admin']],
  ['equipment', 'Equipment of the company, who has it, what is spare or in repair', '/operations/equipment', ['admin']],
  ['subscriptions', 'Software, domains and other things that renew: when, price, who uses them', '/operations/subscriptions', ['admin']],
  ['buying', 'What Operations has to buy, and what is on its way', '/operations/buying', ['admin']],
  ['help_requests', 'Requests of employees to Operations: computers, internet, access, office', '/requests/desk/operations', ['admin']],
  ['company_health', 'Health figures of the company with targets', '/founder/health', []],
  ['cash_ahead', 'Cash for the next six months', '/founder/cash', []],
  ['clients_and_profit', 'Income and profit by client and project', '/founder/clients', []],
  ['goals', 'Company goals of this quarter', '/founder/goals', ['hr', 'accountant', 'project_manager', 'bd_manager']],
  ['decisions', 'Decisions of the management', '/founder/decisions', []],
].map(([key, about, path, who, more]) => ({ key, about, path, who, ...more }));

function lookupsFor(user, salaries) {
  const linked = !!user.employee || isPortalRole(user.role);
  return LOOKUPS.filter((l) => (salaries || !l.salary) && (l.who === EVERYBODY || (l.who === 'linked' ? linked : hasFullAccess(user) || l.who.includes(user.role))));
}

// Private details nobody asks an AI about, and what only the program needs.
const NEVER = /passw|secret|token|cnic|iban|bank(name|account)|accountnumber|accounttitle|payto|picture|image|birthday|emergency|^address$|^owner$|^user$|^__v$|deviceuser|snapshot|recovery|twostep|^deleted|^isdeleted$|^can[A-Z]|^updatedAt$/i;
const PAY = /salary|salaries|gross|net ?(pay|salary)|payroll|payslip|allowance|gratuity|\badvance/i;
// Lists that only fill the choices of a form.
const CHOICES = ['categories', 'areas', 'templates', 'sources', 'withholding', 'profiles', 'niches', 'receivers', 'company'];
const LONGEST = 24000; // characters of one answer

function clean(value, { salaries, only, longest = 1500 }, depth = 0) {
  if (Array.isArray(value)) return value.filter((v) => salaries || v?.category !== 'salary').map((v) => clean(v, { salaries, only, longest }, depth + 1));
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value) ? value.slice(0, 16).replace('T', ' ') : value.slice(0, longest);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([k, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !NEVER.test(k) && !CHOICES.includes(k) && (salaries || !PAY.test(k)) && (!only || only.includes(k)) && (k !== '_id' || depth <= 2))
    .map(([k, v]) => [k, clean(v, { salaries, only, longest }, depth + 1)]));
}
// The rows that still fit, and how many there were, so nobody counts a part for the whole.
function shorten(data, longest = LONGEST) {
  const all = JSON.stringify(data ?? null);
  if (all.length <= longest) return all;
  const lists = Array.isArray(data) ? [[null, data]] : Object.entries(data).filter(([, v]) => Array.isArray(v));
  const size = lists.reduce((n, [, v]) => n + JSON.stringify(v).length, 0);
  const share = Math.max(longest - (all.length - size), 4000) / Math.max(size, 1);
  const cut = (v) => (share < 1 && v.length > 5 ? [...v.slice(0, Math.max(Math.floor(v.length * share), 5)), `… only a part: ${v.length} rows in total`] : v);
  return JSON.stringify(Array.isArray(data) ? cut(data) : { ...data, ...Object.fromEntries(lists.map(([k, v]) => [k, cut(v)])) }).slice(0, longest * 1.5);
}

// Asks this same server, the way the person's browser would.
async function lookUp(req, { what, id }, salaries, longest = LONGEST) {
  const found = lookupsFor(req.user, salaries).find((l) => l.key === what);
  if (!found) return { ok: false, text: 'This person cannot open that, or it does not exist.' };
  if (found.id && !/^[a-f\d]{24}$/i.test(String(id || ''))) return { ok: false, text: 'Give the _id of the record.' };
  const res = await fetch(`http://127.0.0.1:${req.socket.localPort}/api${found.path.replace(':id', id)}`, { headers: { authorization: req.headers.authorization }, signal: AbortSignal.timeout(20000) });
  const body = await res.json().catch(() => null);
  if (!res.ok) return { ok: false, text: res.status === 403 ? 'This person has no access to that.' : 'That could not be read.' };
  const data = found.pick ? body?.data?.find((row) => String(row._id) === String(id)) : body?.data;
  if (found.pick && !data) return { ok: false, text: 'There is no such record.' };
  return { ok: true, about: found.pick ? data.title || found.about : found.about, text: shorten(clean(data, { salaries, only: found.only, ...(found.pick && { longest }) }), longest) };
}

module.exports = { lookUp, lookupsFor, PAY };
