// Turns what the builder sends into an automation that can be saved, or says what is wrong with it.
const User = require('../models/User');
const { isDateKey } = require('../utils/calendar');
const { ROLES } = require('../utils/roles');
const catalog = require('./catalog');
const { OPERATORS, NO_VALUE } = require('./conditions');
const { TOKEN, inCompany } = require('./context');
const { actions } = require('./actions');

const MAX_STEPS = 20;
const MAX_CONDITIONS = 10;
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const whole = (value, min, max) => Number.isInteger(Number(value)) && value !== '' && value !== null && Number(value) >= min && Number(value) <= max;
// An action's choices can depend on the company, such as its own onboarding plans.
const optionsOf = async (field, owner) => (typeof field.options === 'function' ? field.options({ owner }) : field.options);
const list = (value) => (Array.isArray(value) ? value : []);

function cleanTiming(trigger, config = {}) {
  if (trigger.kind === 'event') return {};
  if (trigger.afterOnly && config.when !== 'after') throw bad('The ERP only knows this afterwards, so choose “After it”.');
  const time = config.time || '09:00';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('Choose a time of day.');
  if (trigger.kind === 'date') {
    const when = config.when || 'on';
    if (!['before', 'on', 'after'].includes(when)) throw bad('Choose before, on or after the date.');
    if (when !== 'on' && !whole(config.days, 1, 730)) throw bad('Days before or after must be between 1 and 730.');
    return { when, days: when === 'on' ? 0 : Number(config.days), time };
  }
  const every = config.every || 'day';
  if (!['day', 'weekday', 'week', 'month'].includes(every)) throw bad('Choose how often it runs.');
  if (every === 'week' && !whole(config.weekday, 0, 6)) throw bad('Choose a day of the week.');
  if (every === 'month' && !whole(config.monthDay, 1, 31)) throw bad('Choose a day of the month.');
  return { every, time, ...(every === 'week' && { weekday: Number(config.weekday) }), ...(every === 'month' && { monthDay: Number(config.monthDay) }) };
}

function cleanCondition(condition, fields, where) {
  const field = fields.find((f) => f.key === condition?.field);
  if (!field) throw bad(`${where}: choose what to check.`);
  const op = OPERATORS[field.type]?.some(([key]) => key === condition.op) ? condition.op : null;
  if (!op) throw bad(`${where}: choose how to compare ${field.label}.`);
  if (NO_VALUE.includes(op)) return { field: field.key, op };
  const value = typeof condition.value === 'string' ? condition.value.trim() : condition.value;
  if (!['string', 'number'].includes(typeof value) || value === '') throw bad(`${where}: enter a value for ${field.label}.`);
  if (field.type === 'number' && !Number.isFinite(Number(value))) throw bad(`${where}: ${field.label} needs a number.`);
  if (field.type === 'date' && !isDateKey(value)) throw bad(`${where}: ${field.label} needs a date.`);
  if (field.type === 'choice' && !field.options.some((o) => String(o.value) === String(value))) throw bad(`${where}: choose a value for ${field.label}.`);
  return { field: field.key, op, value: field.type === 'number' ? Number(value) : String(value).slice(0, 200) };
}

function cleanText(value, field, fields, where) {
  const text = String(value ?? '').trim();
  if (text.length > (field.max || 1000)) throw bad(`${where}: ${field.label} is too long.`);
  for (const [, key] of text.matchAll(TOKEN)) {
    if (!fields.some((f) => f.key === key)) throw bad(`${where}: {{${key}}} is not available when the automation starts this way.`);
  }
  return text;
}

async function validate(input, owner) {
  const trigger = catalog.triggers.get(input.trigger?.key);
  if (!trigger) throw bad('Choose what starts the automation.');
  const fields = catalog.fieldsOf(trigger);
  const name = String(input.name || '').trim();
  if (!name) throw bad('Give the automation a name.');
  if (name.length > 80) throw bad('The name cannot be longer than 80 characters.');

  const conditions = list(input.conditions);
  if (conditions.length > MAX_CONDITIONS) throw bad(`Use at most ${MAX_CONDITIONS} conditions.`);
  const steps = list(input.steps);
  if (!steps.length) throw bad('Add at least one step.');
  if (steps.length > MAX_STEPS) throw bad(`Use at most ${MAX_STEPS} steps.`);

  const reachable = catalog.peopleOf(trigger).map((p) => p.key);
  const named = new Set();
  const cleanPeople = (value, field, where) => {
    const chosen = [...new Set(list(value).map(String))];
    for (const who of chosen) {
      const [type, key] = who.split(':');
      if (type === 'user' && /^[a-f\d]{24}$/i.test(key)) named.add(key);
      else if (!(type === 'role' && ROLES.includes(key)) && !reachable.includes(who)) throw bad(`${where}: one of the chosen people is not available when the automation starts this way.`);
    }
    if (field.required && !chosen.length) throw bad(`${where}: choose at least one person for “${field.label}”.`);
    return chosen;
  };

  const cleanSteps = [];
  for (const [i, step] of steps.entries()) {
    const where = `Step ${i + 1}`;
    const action = actions.get(step?.action);
    if (!action) throw bad(`${where}: choose what to do.`);
    if (action.schedule && trigger.kind !== 'schedule') throw bad(`${where}: “${action.label}” only works on a schedule.`);
    const config = {};
    for (const field of action.fields) {
      const value = step.config?.[field.key];
      const missing = value === undefined || value === null || value === '';
      if (field.type === 'people') config[field.key] = cleanPeople(value, field, where);
      else if (field.type === 'condition') config[field.key] = cleanCondition(value, fields, where);
      else if (field.type === 'boolean') config[field.key] = value === true;
      else if (missing) {
        if (field.required) throw bad(`${where}: fill in “${field.label}”.`);
      } else if (field.type === 'number') {
        if (!whole(value, field.min ?? 0, field.max ?? 1000000)) throw bad(`${where}: “${field.label}” must be a whole number between ${field.min ?? 0} and ${field.max ?? 1000000}.`);
        config[field.key] = Number(value);
      } else if (field.type === 'choice') {
        if (!(await optionsOf(field, owner)).some((o) => String(o.value) === String(value))) throw bad(`${where}: choose a value for “${field.label}”.`);
        config[field.key] = String(value);
      } else {
        config[field.key] = cleanText(value, field, fields, where);
        if (field.required && !config[field.key]) throw bad(`${where}: fill in “${field.label}”.`);
      }
    }
    try {
      await action.check?.({ trigger, config, owner });
    } catch (err) {
      throw err.status ? bad(`${where}: ${err.message}`) : err;
    }
    cleanSteps.push({ action: action.key, config });
  }

  if (named.size && (await User.countDocuments({ $and: [inCompany(owner), { _id: { $in: [...named] } }] })) !== named.size) throw bad('One of the chosen people no longer has an active login.');

  return {
    name,
    trigger: { key: trigger.key, config: cleanTiming(trigger, input.trigger.config) },
    match: input.match === 'any' ? 'any' : 'all',
    conditions: conditions.map((c, i) => cleanCondition(c, fields, `Condition ${i + 1}`)),
    steps: cleanSteps,
  };
}

module.exports = { validate, optionsOf };
