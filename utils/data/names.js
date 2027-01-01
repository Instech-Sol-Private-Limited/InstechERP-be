// Other records are written by their name in a file. Two with the same name get their id behind it, so that a file that
// comes back always finds the right one.
const mongoose = require('mongoose');
const { companyMembers, projectFilter } = require('../projects/access');
const { plain, wrong } = require('./cells');

const own = (req) => ({ owner: req.companyOwnerId });
// [what it is called in a message, field with the name, filter, other fields that find it too]
const SOURCES = {
  User: ['login', 'name', async (req) => ({ _id: { $in: await companyMembers(req.companyOwnerId) } }), 'email'],
  Employee: ['employee', 'employeeName', own, 'cnic companyEmail'],
  Project: ['project', 'name', projectFilter],
  Designation: ['designation', 'name', own],
  Shift: ['shift', 'name', own],
  Vendor: ['supplier', 'name', own],
  MoneyAccount: ['account', 'name', own],
  JobOpening: ['position', 'title', own],
  Invoice: ['invoice', 'number', own],
  Lead: ['client', 'clientName', own],
  CompanyLoan: ['loan', 'lender', own],
  Policy: ['policy', 'current.title', own],
  // These are only looked for on the project of the same row.
  ProjectTask: ['task', 'title', own, '', true],
  Sprint: ['sprint', 'name', own, '', true],
  Release: ['release', 'version', own, '', true],
};
const ID = /\[([0-9a-f]{24})\]\s*$/i;
const at = (doc, path) => path.split('.').reduce((value, key) => value?.[key], doc);

async function load(req, name) {
  if (name === 'Milestone') {
    const plans = await mongoose.model('ProjectPlan').find(own(req)).select('project milestones._id milestones.title').lean();
    return plans.flatMap((p) => p.milestones.map((m) => ({ id: String(m._id), label: m.title, others: [], project: String(p.project) })));
  }
  const [, field, filter, others = '', onProject] = SOURCES[name];
  const docs = await mongoose.model(name).find(await filter(req)).select(`${field} ${others} ${onProject ? 'project' : ''}`).lean();
  return docs.map((d) => ({ id: String(d._id), label: at(d, field) || '', others: others.split(' ').filter(Boolean).map((k) => d[k]).filter(Boolean), project: onProject ? String(d.project) : '' }));
}

// Loads what the columns of a set point to. Gives { nameOf(model, id), find(model, text, project) }.
async function namesFor(req, columns) {
  const wanted = [...new Set(columns.flatMap((c) => [c.ref, ...(c.fields || []).map((f) => f.ref)]).filter(Boolean))];
  const lists = Object.fromEntries(await Promise.all(wanted.map(async (name) => {
    const list = await load(req, name);
    const times = new Map();
    const key = (e) => `${e.project}|${plain(e.label)}`;
    for (const e of list) times.set(key(e), (times.get(key(e)) || 0) + 1);
    return [name, { list, byId: new Map(list.map((e) => [e.id, e])), twice: (e) => times.get(key(e)) > 1 }];
  })));
  return {
    nameOf(name, id) {
      const { byId, twice } = lists[name];
      const e = byId.get(String(id?._id || id));
      if (!e) return '';
      return twice(e) || !e.label ? `${e.label} [${e.id}]`.trim() : e.label;
    },
    find(name, value, project) {
      const { list, byId } = lists[name];
      const what = name === 'Milestone' ? 'milestone' : SOURCES[name][0];
      const text = String(value).trim();
      const id = text.match(ID)?.[1].toLowerCase();
      const near = (e) => !e.project || !project || e.project === String(project);
      if (id && byId.has(id) && near(byId.get(id))) return id;
      const wantedName = plain(text.replace(ID, ''));
      const found = list.filter((e) => near(e) && (plain(e.label) === wantedName || e.others.some((o) => plain(o) === wantedName)));
      if (found.length === 1) return found[0].id;
      if (!found.length) throw wrong(`There is no ${what} called "${text.slice(0, 60)}"`);
      throw wrong(`There are ${found.length} with the name "${text.slice(0, 60)}". ${name === 'User' ? 'Write the email address instead' : 'Write the id behind the name, as an export does'}`);
    },
  };
}

module.exports = { namesFor };
