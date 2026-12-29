// Everything an automation can start from. Each file in this folder describes one part of the ERP and is
// loaded by itself: { triggers, actions, templates }. See core.js for the shape.
const fs = require('fs');

// Salary figures never reach an automation, because its messages can go to anyone.
const PAY = /salary|\bgross|\bnet ?pay|net(salary|pay|total)|compensation|\bctc\b|bank/i;

const triggers = new Map();
const actions = new Map();
const templates = [];

const add = (map, item, file) => {
  if (map.has(item.key)) throw new Error(`Automation "${item.key}" in ${file} is already defined`);
  map.set(item.key, item);
};

for (const file of fs.readdirSync(__dirname).filter((f) => f.endsWith('.js') && f !== 'index.js').sort()) {
  const part = require(`./${file}`);
  for (const t of part.triggers || []) {
    const pay = (t.fields || []).find((f) => PAY.test(`${f.key} ${f.label}`));
    if (pay) throw new Error(`Automation trigger "${t.key}" in ${file} exposes a pay field: ${pay.key}`);
    if (t.kind === 'date' && typeof t.find !== 'function') throw new Error(`Date trigger "${t.key}" in ${file} needs find()`);
    add(triggers, { kind: 'event', about: 'employee', fields: [], people: [], ...t }, file);
  }
  for (const a of part.actions || []) add(actions, a, file);
  templates.push(...(part.templates || []));
}

const EMPLOYEE_FIELDS = [
  { key: 'employee.name', label: 'Employee name', type: 'text' },
  { key: 'employee.department', label: 'Department', type: 'text' },
  { key: 'employee.designation', label: 'Designation', type: 'text' },
  { key: 'employee.manager', label: "Manager's name", type: 'text' },
  { key: 'employee.joined', label: 'Joining date', type: 'date' },
];

// What conditions can check and messages can mention for a trigger.
function fieldsOf(trigger) {
  const own = (trigger.fields || []).map((f) => ({ type: 'text', ...f }));
  const record = trigger.recordLabel === null || trigger.kind === 'schedule' ? [] : [{ key: 'record', label: trigger.recordLabel || 'What it is about', type: 'text' }];
  const actor = trigger.kind === 'event' ? [{ key: 'actor', label: 'Who did it', type: 'text' }] : [];
  return [...record, ...own, ...(trigger.about === 'none' ? [] : EMPLOYEE_FIELDS), ...actor, { key: 'today', label: "Today's date", type: 'date' }];
}

// Who a step can reach because of the trigger itself. Roles and named people are always available.
function peopleOf(trigger) {
  return [
    ...(trigger.about === 'none' ? [] : [{ key: 'employee', label: 'The employee' }, { key: 'manager', label: 'Their manager' }]),
    ...(trigger.people || []).map((p) => ({ key: `person:${p.key}`, label: p.label })),
    ...(trigger.kind === 'event' ? [{ key: 'actor', label: 'Whoever did it' }] : []),
  ];
}

module.exports = { triggers, actions, templates, fieldsOf, peopleOf };
