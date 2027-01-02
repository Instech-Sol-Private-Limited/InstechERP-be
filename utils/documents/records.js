// What a document can be filled from. The names and dates come from the records that are already in the ERP, never typed twice.
// Emails have their own, shorter list (utils/mail/records.js), because they leave the company more easily.
const Candidate = require('../../models/Candidate');
const Employee = require('../../models/Employee');
const EmployeeAsset = require('../../models/EmployeeAsset');
const Invoice = require('../../models/Invoice');
const Lead = require('../../models/Lead');
const Project = require('../../models/Project');
const ProjectPlan = require('../../models/ProjectPlan');
const { fail, runsHr } = require('../hr/access');
const { runsAccounts } = require('../accounts/access');
const { withPayments } = require('../accounts/invoices');
const { settingsFor } = require('../accounts/settings');
const { mine, worksInBd } = require('../bd/access');
const { todayKey } = require('../calendar');
const { KINDS: MAIL, companyFor, day, employeeFilter, firstName, money, seesAll, words } = require('../mail/records');
const { followsProjects, projectFilter, seesPrices } = require('../projects/access');
const { factsFor, settled, shiftText } = require('../hr/policyFacts');
const { canSeeSalaries } = require('../salaryAccess');
const { shiftFor } = require('../shifts');
const { table } = require('./content');

const isAdmin = (user) => user.role === 'admin';
const rupees = (n) => (n > 0 ? `PKR ${Number(n).toLocaleString('en-US')}` : '');
const TYPES = { full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', internship: 'Internship' };

// "2 years and 3 months", from the first to the last day.
function serviceLength(from, to) {
  if (!from) return '';
  const a = new Date(from);
  const b = new Date(to || `${todayKey()}T00:00:00Z`);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  if (months < 1) return 'less than a month';
  const say = (n, what) => n > 0 && `${n} ${what}${n === 1 ? '' : 's'}`;
  return [say(Math.floor(months / 12), 'year'), say(months % 12, 'month')].filter(Boolean).join(' and ');
}

// A field is [key, name] or [key, name, { pay, block, can(user) }]. A block is a whole table.
const KINDS = {
  employee: {
    label: 'An employee',
    allowed: seesAll,
    fields: [
      ['name', 'Full name'], ['firstName', 'First name'], ['designation', 'Designation'], ['department', 'Department'], ['manager', 'Manager'], ['type', 'Kind of employment'],
      ['joined', 'Joining date'], ['lastDay', 'Last working day'], ['service', 'Length of service'], ['probationEnds', 'End of probation'], ['confirmed', 'Confirmed on'],
      ['hours', 'Working days and hours'], ['workLocation', 'Work location'], ['cnic', 'CNIC'], ['address', 'Home address', { can: (u) => runsHr(u) || isAdmin(u) }],
      ['salary', 'Monthly salary', { pay: true }], ['yearlySalary', 'Yearly salary', { pay: true }], ['equipment', 'Table of their equipment', { block: true }],
    ],
    // People who left are here too: they are the ones who need an experience letter.
    list: async (req) => (await Employee.find(employeeFilter(req)).select('employeeName designation status').sort('employeeName').lean())
      .sort((a, b) => (a.status !== 'active') - (b.status !== 'active'))
      .map((e) => ({ _id: e._id, label: e.employeeName, detail: [e.designation, e.status !== 'active' && 'left'].filter(Boolean).join(', ') })),
    async load(req, id) {
      const e = await Employee.findOne({ _id: id, ...employeeFilter(req) }).populate('manager', 'name').lean();
      if (!e) return null;
      const [assets, shift] = await Promise.all([EmployeeAsset.find({ owner: req.companyOwnerId, employee: e._id, returnedOn: null }).sort('givenOn').lean(), shiftFor(e)]);
      const rows = assets.length ? assets.map((a) => [a.name, a.tag || '-', day(a.givenOn), a.note || 'Good']) : [['[item]', '[serial number]', '[date]', '[condition]'], ['[item]', '[serial number]', '[date]', '[condition]']];
      return {
        name: e.employeeName,
        values: {
          name: e.employeeName, firstName: firstName(e.employeeName), designation: e.designation, department: e.department, manager: e.manager?.name || e.supervisor, type: TYPES[e.employmentType],
          joined: day(e.dateOfJoining), lastDay: day(e.lastWorkingDay), service: serviceLength(e.dateOfJoining, e.lastWorkingDay), probationEnds: day(e.probationEndsOn), confirmed: day(e.confirmedOn),
          hours: shift && shiftText(shift), workLocation: e.workLocation, cnic: e.cnic, address: e.address, salary: rupees(e.basicSalary), yearlySalary: rupees(e.basicSalary * 12),
        },
        blocks: { equipment: table([['Item', 'Serial number or label', 'Given on', 'Condition'], ...rows], { widths: [200, 180, 140, 120] }) },
      };
    },
  },
  candidate: {
    label: 'A candidate',
    allowed: runsHr,
    fields: [
      ['name', 'Full name'], ['firstName', 'First name'], ['email', 'Email'], ['phone', 'Phone'], ['position', 'Position'], ['department', 'Department'], ['type', 'Kind of employment'], ['location', 'Work location'],
      ['joiningDate', 'Joining date in the offer'], ['probation', 'Probation in the offer'], ['terms', 'Other terms of the offer', { pay: true }], ['salary', 'Salary in the offer', { pay: true }],
    ],
    list: MAIL.candidate.list,
    async load(req, id) {
      const c = await Candidate.findOne({ _id: id, owner: req.companyOwnerId }).select('name email phone opening offer').populate('opening', 'title department employmentType location').lean();
      if (!c) return null;
      // An offer counts once the Operations Manager or the Super Admin has approved it.
      const offer = ['approved', 'sent', 'accepted'].includes(c.offer?.status) ? c.offer : null;
      const months = offer?.probationMonths;
      return {
        name: c.name,
        values: {
          name: c.name, firstName: firstName(c.name), email: c.email, phone: c.phone, position: c.opening?.title, department: c.opening?.department, type: TYPES[c.opening?.employmentType], location: c.opening?.location,
          joiningDate: day(offer?.joiningDate), probation: months ? `${months} month${months === 1 ? '' : 's'}` : '', terms: offer?.terms, salary: rupees(offer?.salary),
        },
      };
    },
  },
  lead: {
    label: 'A client from the leads',
    allowed: worksInBd,
    fields: [['client', 'Client'], ['clientFirstName', "Client's first name"], ['country', 'Country'], ['title', 'Job title'], ['offer', 'What was offered'], ['value', 'What it is worth'], ['meeting', 'Meeting date']],
    list: async (req) => (await Lead.find(mine(req, 'bd')).select('clientName title').sort('-repliedOn').limit(500).lean()).map((l) => ({ _id: l._id, label: l.clientName, detail: l.title })),
    async load(req, id) {
      const l = await Lead.findOne({ _id: id, ...mine(req, 'bd') }).select('clientName country title offer value currency meetingOn').lean();
      return l && { name: l.clientName, values: { client: l.clientName, clientFirstName: firstName(l.clientName), country: l.country, title: l.title, offer: l.offer, value: l.value > 0 ? money(l.value, l.currency) : '', meeting: day(l.meetingOn) } };
    },
  },
  project: {
    label: 'A project and its client',
    allowed: (user) => followsProjects(user) || user.role === 'accountant',
    fields: [
      ['name', 'Project'], ['client', 'Client'], ['clientFirstName', "Client's first name"], ['clientEmail', "Client's email", { can: seesPrices }], ['description', 'Description'], ['start', 'Start date'], ['deadline', 'Deadline'],
      ['stage', 'Stage'], ['progress', 'Progress'], ['managers', 'Project manager'], ['price', 'Price', { can: seesPrices }], ['delivered', 'Delivered on'], ['supportUntil', 'Support until'],
      ['milestones', 'Table of milestones', { block: true }],
    ],
    list: MAIL.project.list,
    async load(req, id) {
      const p = await Project.findOne({ _id: id, ...(await projectFilter(req)) }).populate('projectManagers', 'name').lean();
      if (!p) return null;
      const plan = await ProjectPlan.findOne({ project: p._id }).select('milestones deliveredOn supportUntil brief.overview').lean();
      const steps = [...(plan?.milestones || [])].sort((a, b) => a.due.localeCompare(b.due)).map((m) => [m.title, day(m.due), m.doneOn ? `Done on ${day(m.doneOn)}` : m.due < todayKey() ? 'Late' : 'Planned']);
      return {
        name: p.name,
        values: {
          name: p.name, client: p.clientName, clientFirstName: firstName(p.clientName), clientEmail: p.clientEmail, description: plan?.brief?.overview || p.description, start: day(p.startDate), deadline: day(p.deadline),
          stage: p.deliveryStage === 'qa' ? 'QA' : words(p.deliveryStage), progress: `${p.completionPercent || 0}%`, managers: p.projectManagers.map((m) => m.name).join(', '),
          price: p.type === 'hourly' ? p.hourlyRate > 0 && `${money(p.hourlyRate, p.currency)} an hour` : p.fixedAmount > 0 && money(p.fixedAmount, p.currency),
          delivered: day(plan?.deliveredOn), supportUntil: day(plan?.supportUntil),
        },
        blocks: { milestones: table([['Milestone', 'Date', 'Status'], ...(steps.length ? steps : [['[milestone]', '[date]', '[status]']])], { widths: [340, 150, 150] }) },
      };
    },
  },
  invoice: {
    label: 'An invoice',
    allowed: runsAccounts,
    fields: [
      ['number', 'Invoice number'], ['client', 'Client'], ['clientAddress', "Client's address"], ['clientEmail', "Client's email"], ['project', 'Project'], ['issued', 'Invoice date'], ['due', 'Due date'],
      ['total', 'Total'], ['paid', 'Paid so far'], ['left', 'Still to pay'], ['paidOn', 'Day of the last payment'], ['paidThrough', 'Paid through'], ['note', 'Note on the invoice'], ['payTo', 'How to pay'],
      ['lines', 'Table of lines and total', { block: true }],
    ],
    list: MAIL.invoice.list,
    async load(req, id) {
      const row = await Invoice.findOne({ _id: id, owner: req.companyOwnerId, status: 'sent' }).lean();
      if (!row) return null;
      const [[i], project, settings] = await Promise.all([withPayments(req.companyOwnerId, [row]), Project.findById(row.project).select('name').lean(), settingsFor(req.companyOwnerId)]);
      const sum = i.lines.reduce((s, l) => s + Math.round(l.quantity * l.price * 100) / 100, 0);
      const plain = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const last = i.payments[i.payments.length - 1];
      const extra = (label, value) => ['', '', label, value];
      const tax = i.total - (sum - i.discount);
      return {
        name: i.number,
        values: {
          number: i.number, client: i.clientName, clientAddress: i.clientAddress, clientEmail: i.clientEmail, project: project?.name, issued: day(i.issueDate), due: day(i.dueDate),
          total: money(i.total, i.currency), paid: money(i.paid, i.currency), left: money(i.left, i.currency), paidOn: last && day(last.date.toISOString()), paidThrough: last?.paymentMethod, note: i.note, payTo: settings.company?.payTo,
        },
        blocks: {
          lines: table([
            ['Description', 'Quantity', `Price (${i.currency})`, `Amount (${i.currency})`],
            ...i.lines.map((l) => [l.text, String(l.quantity), plain(l.price), plain(l.quantity * l.price)]),
            ...(i.discount > 0 || tax > 0.004 ? [extra('Subtotal', plain(sum))] : []),
            ...(i.discount > 0 ? [extra('Discount', `-${plain(i.discount)}`)] : []),
            ...(tax > 0.004 ? [extra(`Sales tax, ${i.taxPercent}%`, plain(tax))] : []),
            extra('**Total**', `**${plain(i.total)}**`),
          ], { widths: [280, 100, 130, 130], right: [1, 2, 3] }),
        },
      };
    },
  },
};

const COMMON = [
  ['document.number', 'Number of this document'], ['today', "Today's date"], ['me.name', 'Your name'], ['me.designation', 'Your designation'],
  ['company.name', 'Company name'], ['company.address', 'Company address'], ['company.phone', 'Company phone'], ['company.email', 'Company email'], ['company.taxNumber', 'Company tax number'],
  ...Object.entries({
    hours: 'Working days and hours', break: 'Break', annualLeave: 'Annual leave, days', casualLeave: 'Casual leave, days', sickLeave: 'Sick leave, days', payday: 'Payday',
    probation: 'Probation, months', probationNotice: 'Notice during probation, days', notice: 'Notice, days', settlement: 'What the final settlement covers', hrEmail: 'Email of HR',
  }).map(([key, label]) => [`rules.${key}`, `Company rule: ${label}`]),
];
// Where each of these rules comes from (utils/hr/policyFacts.js). A suggestion nobody has confirmed stays out of contracts.
const RULES = {
  hours: 'work.shifts', break: 'work.break', annualLeave: 'leave.annual', casualLeave: 'leave.casual', sickLeave: 'leave.sick', payday: 'pay.day',
  probation: 'join.probation', probationNotice: 'join.notice', notice: 'exit.notice', settlement: 'exit.covers', hrEmail: 'contact.hr',
};

const mayUse = (user, about) => about === 'none' || (Object.hasOwn(KINDS, about) && KINDS[about].allowed(user));
const kindsFor = (user) => Object.keys(KINDS).filter((k) => KINDS[k].allowed(user));
// [{ key, label, block, pay }] that this person may put in a template about `about`.
function fieldsFor(user, about) {
  const own = mayUse(user, about) && about !== 'none' ? KINDS[about].fields : [];
  return [
    ...own.filter(([, , o = {}]) => (!o.pay || canSeeSalaries(user)) && (!o.can || o.can(user))).map(([key, label, o = {}]) => ({ key: `${about}.${key}`, label, block: !!o.block, pay: !!o.pay })),
    ...COMMON.map(([key, label]) => ({ key, label, block: false, pay: false })),
  ];
}
// What clients pay, and how to reach them.
const PRICE_KEYS = new Set(Object.entries(KINDS).flatMap(([about, k]) => k.fields.filter(([, , o]) => o?.can === seesPrices).map(([key]) => `${about}.${key}`)));
const PAY_KEYS = new Set(Object.entries(KINDS).flatMap(([about, k]) => k.fields.filter(([, , o]) => o?.pay).map(([key]) => `${about}.${key}`)));
const LABELS = Object.fromEntries([...Object.entries(KINDS).flatMap(([about, k]) => k.fields.map(([key, label]) => [`${about}.${key}`, label])), ...COMMON]);

// The details for one document: what each field says, and the tables.
async function valuesFor(req, about, id, number) {
  if (!mayUse(req.user, about)) throw fail(403, 'You cannot open these records.');
  const record = about === 'none' ? { name: '', values: {} } : /^[a-f\d]{24}$/i.test(String(id)) ? await KINDS[about].load(req, id) : null;
  if (!record) throw fail(404, 'This record was not found, or it is not yours.');
  const [company, facts] = await Promise.all([companyFor(req.companyOwnerId), factsFor(req.companyOwnerId)]);
  const known = settled(facts);
  const all = {
    ...Object.fromEntries(Object.entries(RULES).map(([key, fact]) => [`rules.${key}`, known[fact]?.replaceAll('\n- ', '\n')])),
    'document.number': number, today: day(todayKey()), 'me.name': req.user.name, 'me.designation': req.user.designation || (req.user.role === 'hr' ? 'HR' : words(req.user.role)),
    'company.name': company.name, 'company.address': company.address, 'company.phone': company.phone, 'company.email': company.email, 'company.taxNumber': company.taxNumber,
    ...Object.fromEntries(Object.entries(record.values).map(([k, v]) => [`${about}.${k}`, v])),
  };
  const allowed = new Set(fieldsFor(req.user, about).map((f) => f.key));
  return {
    name: record.name,
    values: Object.fromEntries(Object.entries(all).filter(([k, v]) => v && allowed.has(k)).map(([k, v]) => [k, String(v)])),
    blocks: Object.fromEntries(Object.entries(record.blocks || {}).map(([k, v]) => [`${about}.${k}`, v]).filter(([k]) => allowed.has(k))),
  };
}

// Puts the details in the text. A field without a value stays, so that it is seen and filled in by hand.
function fillContent(content, { values, blocks }) {
  const walk = (node) => {
    const key = node.attrs?.key;
    if (node.type === 'fieldBlock') return blocks[key] ? [blocks[key]] : [node];
    if (node.type === 'field') {
      if (!values[key]) return [node];
      // The value is text and nothing else, whatever it looks like.
      return values[key].split(/\r?\n/).flatMap((line, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line, ...(node.marks && { marks: node.marks }) }] : [])]);
    }
    return [node.content ? { ...node, content: node.content.flatMap(walk) } : node];
  };
  return walk(content)[0];
}

module.exports = { KINDS, LABELS, PAY_KEYS, PRICE_KEYS, fieldsFor, fillContent, kindsFor, mayUse, valuesFor };
