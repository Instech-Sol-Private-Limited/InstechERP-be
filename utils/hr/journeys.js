const Employee = require('../../models/Employee');
const EmployeeAsset = require('../../models/EmployeeAsset');
const Journey = require('../../models/Journey');
const JourneyTemplate = require('../../models/JourneyTemplate');
const { DEFAULT_STEPS } = require('./journeySteps');
const { fail, runsHr, same } = require('./access');
const { addDays, todayKey } = require('../calendar');
const { emitEvent } = require('../events');
const { hasFullAccess } = require('../roles');

const stepsOf = async (owner, kind) => (await JourneyTemplate.findOne({ owner, kind }).lean())?.steps || DEFAULT_STEPS[kind];

const describe = (journey, employee, data = {}) => ({
  owner: journey.owner,
  employee: journey.employee._id || journey.employee,
  record: { kind: journey.kind, id: journey._id, label: employee.employeeName },
  data,
});

async function startJourney({ owner, user, kind, employee, date, exit }) {
  if (await Journey.exists({ employee: employee._id, kind, status: 'active' })) throw fail(409, `${employee.employeeName} already has an open ${kind} list.`);
  const today = todayKey();
  // A step whose day has already passed is due now.
  const steps = (await stepsOf(owner, kind)).map(({ title, assignee, day }) => {
    const due = addDays(date, day);
    return { title, assignee, due: due < today ? today : due };
  });
  const journey = await Journey.create({ owner, kind, employee: employee._id, date, steps, ...(exit && { exit }), startedBy: user._id });
  emitEvent(`hr.${kind}.started`, { ...describe(journey, employee, { date }), actor: user._id });
  return journey;
}

// Whose step it is. `employee` is the person who joins or leaves, with their manager.
function ownsStep(user, step, employee) {
  if (step.assignee === 'employee') return same(user.employee, employee);
  if (step.assignee === 'manager') return same(employee?.manager, user);
  if (step.assignee === 'accounts') return user.role === 'accountant';
  if (step.assignee === 'operations') return user.role === 'operations_manager';
  return user.role === 'hr';
}

// HR can also tick a step for the manager or the employee. Accounts and the Operations Manager answer for their own.
const canTick = (user, step, employee) => hasFullAccess(user) || ownsStep(user, step, employee) || (runsHr(user) && ['manager', 'employee'].includes(step.assignee));

// Closes the list once everything on it is done. Someone leaving must also have left and returned everything.
async function closeIfDone(journey, user) {
  if (journey.status !== 'active' || !journey.steps.length || journey.steps.some((s) => !s.doneAt)) return journey;
  if (journey.kind === 'offboarding' && (!journey.leftAt || (await EmployeeAsset.exists({ employee: journey.employee, returnedOn: null })))) return journey;
  const closed = await Journey.findOneAndUpdate({ _id: journey._id, status: 'active' }, { $set: { status: 'completed', finishedAt: new Date() } }, { new: true });
  if (!closed) return journey;
  const employee = await Employee.findById(journey.employee).select('employeeName').lean();
  emitEvent(`hr.${journey.kind}.completed`, { ...describe(closed, employee || { employeeName: 'Former employee' }), actor: user._id });
  return closed;
}

module.exports = { stepsOf, startJourney, describe, ownsStep, canTick, closeIfDone };
