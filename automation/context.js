// What a run knows: the values its conditions and messages use, and the people it can reach.
const Employee = require('../models/Employee');
const User = require('../models/User');
const { todayKey } = require('../utils/calendar');
const { FULL_ACCESS_ROLES } = require('../utils/roles');
const catalog = require('./catalog');

const TOKEN = /\{\{\s*([\w.]+)\s*\}\}/g;
const dayOf = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');
const showDay = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function display(field, value) {
  if (value === undefined || value === null || value === '') return 'not set';
  if (field.type === 'choice') return field.options?.find((o) => String(o.value) === String(value))?.label || String(value);
  if (field.type === 'date') return showDay(value);
  if (field.type === 'number') return Number(value).toLocaleString('en-US');
  return String(value);
}

const inCompany = (owner) => ({ $or: [{ _id: owner }, { companyOwner: owner }, { createdBy: owner }], status: 'active' });

// Keeps only what the trigger describes, so nothing else about a record can slip into a message.
function cleanEvent(trigger, event) {
  const data = {};
  for (const f of trigger.fields) {
    const value = event.data?.[f.key];
    if (value === undefined || value === null) continue;
    data[f.key] = f.type === 'date' ? (typeof value === 'string' && value.length === 10 ? value : dayOf(value)) : value;
  }
  const people = Object.fromEntries(trigger.people.filter((p) => event.people?.[p.key]).map((p) => [p.key, [].concat(event.people[p.key]).filter(Boolean).map(String)]));
  const record = event.record ? { kind: event.record.kind || '', id: String(event.record.id || ''), label: String(event.record.label || ''), link: event.record.link || '' } : null;
  return { type: trigger.key, actor: event.actor ? String(event.actor) : null, employee: event.employee ? String(event.employee._id || event.employee) : null, record, data, people };
}

async function contextFor(owner, trigger, event) {
  const [employee, actor] = await Promise.all([
    event.employee && Employee.findOne({ _id: event.employee, owner }).select('employeeName department designation manager dateOfJoining status').populate('manager', 'name').lean(),
    event.actor && User.findById(event.actor).select('name').lean(),
  ]);
  const values = {
    ...event.data,
    record: event.record?.label || '',
    actor: actor?.name || '',
    today: todayKey(),
    ...(employee && {
      'employee.name': employee.employeeName,
      'employee.department': employee.department,
      'employee.designation': employee.designation,
      'employee.manager': employee.manager?.name || '',
      'employee.joined': dayOf(employee.dateOfJoining),
    }),
  };
  const fields = catalog.fieldsOf(trigger);
  const fill = (text, max = 2000) => String(text || '').replace(TOKEN, (all, key) => {
    const field = fields.find((f) => f.key === key);
    return field ? display(field, values[key]) : '';
  }).slice(0, max);

  // Active logins for choices such as "manager", "role:hr" or "user:<id>".
  async function peopleFor(list = []) {
    const ids = [];
    const roles = [];
    const missing = [];
    let linked = false;
    for (const who of list) {
      const [type, key] = who.split(':');
      if (type === 'role') roles.push(key);
      else if (type === 'user') ids.push(key);
      else if (type === 'employee') linked = true;
      else if (type === 'manager') employee?.manager ? ids.push(employee.manager._id) : missing.push('a manager for this employee');
      else if (type === 'actor' && event.actor) ids.push(event.actor);
      else if (type === 'person') {
        const person = trigger.people.find((p) => p.key === key);
        const found = person?.find ? await person.find({ owner, event }) : event.people?.[key];
        ids.push(...[].concat(found || []));
      }
    }
    const wanted = [{ _id: { $in: ids } }, { role: { $in: roles } }, ...(linked && event.employee ? [{ employee: event.employee }] : [])];
    // What the Operations Manager has to know reaches the Super Admin while nobody has that role.
    if (roles.includes('operations_manager') && !(await User.exists({ $and: [inCompany(owner), { role: 'operations_manager' }] }))) roles.push('superadmin');
    const users = await User.find({ $and: [inCompany(owner), { $or: wanted }] }).select('name role employee email').sort('name').lean();
    if (linked && !users.some((u) => String(u.employee) === event.employee)) missing.push('a login for this employee');
    return { users, missing };
  }
  const administrators = () => User.find({ $and: [inCompany(owner), { role: { $in: FULL_ACCESS_ROLES } }] }).select('name role employee').lean();

  return { owner, trigger, event, employee, values, fields, fill, peopleFor, administrators };
}

module.exports = { TOKEN, cleanEvent, contextFor, inCompany, display };
