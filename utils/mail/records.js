// The ERP records a template can be filled from, and who may use them. Salaries, bank details, prices of projects
// and private notes are not offered here, so no template can put them in an email.
const Candidate = require('../../models/Candidate');
const Employee = require('../../models/Employee');
const Invoice = require('../../models/Invoice');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const { fail, runsHr } = require('../hr/access');
const { runsAccounts } = require('../accounts/access');
const { withPayments } = require('../accounts/invoices');
const { settingsFor } = require('../accounts/settings');
const { companyMembers, followsProjects, projectFilter } = require('../projects/access');
const { mine, worksInBd } = require('../bd/access');
const { MANAGER_ROLES } = require('../roles');
const { todayKey } = require('../calendar');
const { escapeHtml } = require('./html');

const TIME_ZONE = process.env.COMPANY_TIMEZONE || 'Asia/Karachi';
const day = (value) => (value ? new Date(typeof value === 'string' ? `${value.slice(0, 10)}T00:00:00Z` : value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
const at = (value, options) => (value ? new Date(value).toLocaleString('en-GB', { ...options, timeZone: TIME_ZONE }) : '');
const money = (value, currency) => `${currency} ${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const words = (value) => { const text = String(value || '').replaceAll('_', ' '); return text.charAt(0).toUpperCase() + text.slice(1); };

// HR, Accounts and admins see every employee record; the other managers see their own team.
const seesAll = (user) => runsHr(user) || ['admin', 'accountant'].includes(user.role);
const employeeFilter = (req) => ({ owner: req.companyOwnerId, ...(!seesAll(req.user) && { manager: req.user._id }) });

const ownLeads = (req) => mine(req, 'bd');

const KINDS = {
  employee: {
    label: 'An employee',
    allowed: (user) => seesAll(user) || MANAGER_ROLES.includes(user.role),
    fields: { name: 'Full name', firstName: 'First name', designation: 'Designation', department: 'Department', manager: 'Manager', joined: 'Joining date', workLocation: 'Work location', probationEnds: 'End of probation', lastDay: 'Last working day' },
    list: async (req) => (await Employee.find({ ...employeeFilter(req), status: 'active' }).select('employeeName designation').sort('employeeName').lean()).map((e) => ({ _id: e._id, label: e.employeeName, detail: e.designation })),
    async load(req, id) {
      const e = await Employee.findOne({ _id: id, ...employeeFilter(req) }).select('employeeName email designation department manager supervisor dateOfJoining workLocation probationEndsOn lastWorkingDay').populate('manager', 'name').lean();
      return e && { to: e.email, name: e.employeeName, values: { name: e.employeeName, firstName: firstName(e.employeeName), designation: e.designation, department: e.department, manager: e.manager?.name || e.supervisor, joined: day(e.dateOfJoining), workLocation: e.workLocation, probationEnds: day(e.probationEndsOn), lastDay: day(e.lastWorkingDay) } };
    },
  },
  candidate: {
    label: 'A candidate',
    allowed: runsHr,
    fields: { name: 'Full name', firstName: 'First name', position: 'Position', interviewDate: 'Next interview, date', interviewTime: 'Next interview, time', interviewTitle: 'Next interview, name', interviewPlace: 'Next interview, place or link', joiningDate: 'Joining date in the offer' },
    list: async (req) => (await Candidate.find({ owner: req.companyOwnerId }).select('name opening stage').populate('opening', 'title').sort('-createdAt').limit(500).lean()).map((c) => ({ _id: c._id, label: c.name, detail: [c.opening?.title, words(c.stage)].filter(Boolean).join(', ') })),
    async load(req, id) {
      const c = await Candidate.findOne({ _id: id, owner: req.companyOwnerId }).select('name email opening interviews offer.joiningDate').populate('opening', 'title').lean();
      if (!c) return null;
      const next = c.interviews.filter((i) => i.status === 'planned' && i.at > new Date()).sort((a, b) => a.at - b.at)[0];
      return {
        to: c.email,
        name: c.name,
        values: {
          name: c.name, firstName: firstName(c.name), position: c.opening?.title, joiningDate: day(c.offer?.joiningDate),
          interviewDate: at(next?.at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
          interviewTime: next && `${at(next.at, { hour: '2-digit', minute: '2-digit' })} (${TIME_ZONE.split('/').pop().replaceAll('_', ' ')} time)`,
          interviewTitle: next?.title, interviewPlace: next?.place,
        },
      };
    },
  },
  // The ERP does not keep the email address of a client before there is a project, so it is typed in the email.
  lead: {
    label: 'A client from the leads',
    allowed: worksInBd,
    fields: { client: 'Client', clientFirstName: "Client's first name", title: 'Job title', meeting: 'Meeting date' },
    list: async (req) => (await Lead.find(ownLeads(req)).select('clientName title').sort('-repliedOn').limit(500).lean()).map((l) => ({ _id: l._id, label: l.clientName, detail: l.title })),
    async load(req, id) {
      const l = await Lead.findOne({ _id: id, ...ownLeads(req) }).select('clientName title meetingOn').lean();
      return l && { to: '', name: l.clientName, values: { client: l.clientName, clientFirstName: firstName(l.clientName), title: l.title, meeting: day(l.meetingOn) } };
    },
  },
  project: {
    label: 'A project and its client',
    allowed: (user) => followsProjects(user) || user.role === 'accountant',
    fields: { name: 'Project', client: 'Client', clientFirstName: "Client's first name", deadline: 'Deadline', stage: 'Stage', progress: 'Progress' },
    list: async (req) => (await Project.find(await projectFilter(req)).select('name clientName status').sort('-createdAt').limit(500).lean()).map((p) => ({ _id: p._id, label: p.name, detail: [p.clientName, p.status !== 'active' && words(p.status)].filter(Boolean).join(', ') })),
    async load(req, id) {
      const p = await Project.findOne({ _id: id, ...(await projectFilter(req)) }).select('name clientName clientEmail deadline deliveryStage completionPercent').lean();
      return p && { to: p.clientEmail, name: p.clientName, values: { name: p.name, client: p.clientName, clientFirstName: firstName(p.clientName), deadline: day(p.deadline), stage: p.deliveryStage === 'qa' ? 'QA' : words(p.deliveryStage), progress: `${p.completionPercent || 0}%` } };
    },
  },
  invoice: {
    label: 'An invoice',
    allowed: runsAccounts,
    fields: { number: 'Invoice number', client: 'Client', project: 'Project', total: 'Total', left: 'Still to pay', issued: 'Invoice date', due: 'Due date' },
    list: async (req) => (await Invoice.find({ owner: req.companyOwnerId, status: 'sent' }).select('number clientName').sort('-serial').limit(500).lean()).map((i) => ({ _id: i._id, label: i.number, detail: i.clientName })),
    async load(req, id) {
      const row = await Invoice.findOne({ _id: id, owner: req.companyOwnerId, status: 'sent' }).lean();
      if (!row) return null;
      const [[i], project] = await Promise.all([withPayments(req.companyOwnerId, [row]), Project.findOne({ _id: row.project, user: { $in: await companyMembers(req.companyOwnerId) } }).select('name').lean()]);
      return { to: i.clientEmail, name: i.clientName, values: { number: i.number, client: i.clientName, project: project?.name, total: money(i.total, i.currency), left: money(i.left, i.currency), issued: day(i.issueDate), due: day(i.dueDate) } };
    },
  },
};

const COMMON = { 'me.name': 'Your name', 'me.designation': 'Your designation', 'company.name': 'Company name', today: "Today's date" };
const TOKEN = /\{\{\s*([\w.]+)\s*\}\}/g;

const fieldsOf = (about) => ({ ...Object.fromEntries(Object.entries(KINDS[about]?.fields || {}).map(([k, label]) => [`${about}.${k}`, label])), ...COMMON });
const kindsFor = (user) => Object.entries(KINDS).filter(([, k]) => k.allowed(user)).map(([key]) => key);
const mayUse = (user, about) => about === 'none' || !!KINDS[about]?.allowed(user);

async function companyFor(owner) {
  const { company } = await settingsFor(owner);
  return { ...company, name: company?.name || 'Instech Sol' };
}

// A field that does not exist would reach the client as {{something}}, so it is refused when the template is saved.
function checkTokens(about, ...texts) {
  const known = fieldsOf(about);
  for (const text of texts) {
    for (const [, key] of String(text || '').matchAll(TOKEN)) if (!known[key]) throw fail(400, `{{${key}}} is not a field of this kind of template.`);
    if (/\{\{|\}\}/.test(String(text || '').replace(TOKEN, ''))) throw fail(400, 'One of the {{fields}} is not complete. Remove it and add it again.');
  }
}

const EVERY_FIELD = new Set(['none', ...Object.keys(KINDS)].flatMap((about) => Object.keys(fieldsOf(about))));
// Fields somebody forgot to replace. Other text in double brackets is left alone; developers write about it.
const unfilled = (...texts) => [...new Set(texts.flatMap((t) => [...String(t || '').matchAll(TOKEN)].map((m) => m[1]).filter((k) => EVERY_FIELD.has(k))))];

// Puts the details of the record in the template. What the record does not have stays visible and is named in `missing`.
async function fill(req, template, id) {
  const { about } = template;
  if (!mayUse(req.user, about)) throw fail(403, 'You cannot open these records.');
  const record = about === 'none' ? null : await KINDS[about].load(req, id);
  if (about !== 'none' && !record) throw fail(404, 'This record was not found, or it is not yours.');
  const company = await companyFor(req.companyOwnerId);
  const values = { 'me.name': req.user.name, 'me.designation': req.user.designation, 'company.name': company.name, today: day(todayKey()) };
  for (const [k, v] of Object.entries(record?.values || {})) values[`${about}.${k}`] = v;
  const labels = fieldsOf(about);
  const missing = new Set();
  const put = (text, escape) => String(text || '').replace(TOKEN, (all, key) => {
    if (values[key]) return escape(values[key]);
    missing.add(labels[key] || key);
    return all;
  });
  return { to: record?.to ? [{ name: record.name || '', address: record.to }] : [], subject: put(template.subject, String), html: put(template.html, escapeHtml), missing: [...missing] };
}

module.exports = { KINDS, checkTokens, companyFor, day, employeeFilter, fieldsOf, fill, firstName, kindsFor, mayUse, money, seesAll, unfilled, words };
