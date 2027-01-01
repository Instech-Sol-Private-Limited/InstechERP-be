// Steps that are done as soon as the ERP can see it, so nobody ticks what they already did somewhere else.
const Employee = require('../../models/Employee');
const EmployeeAsset = require('../../models/EmployeeAsset');
const Journey = require('../../models/Journey');
const Policy = require('../../models/Policy');
const PolicyAcknowledgement = require('../../models/PolicyAcknowledgement');
const { closeIfDone } = require('./journeys');
const { SEEN_STEPS } = require('./journeySteps');
const { isFor } = require('./policies');

const TITLES = Object.values(SEEN_STEPS);

async function done(title, employee) {
  if (title === SEEN_STEPS.setUp) return !!employee.manager && !!(employee.probationEndsOn || employee.confirmedOn);
  if (title === SEEN_STEPS.email) return !!employee.companyEmail;
  if (title === SEEN_STEPS.payroll) return employee.basicSalary > 0 && !!employee.bankAccountNumber;
  if (title === SEEN_STEPS.property) {
    const assets = await EmployeeAsset.find({ employee: employee._id }).select('returnedOn').lean();
    return assets.length > 0 && assets.every((a) => a.returnedOn);
  }
  const policies = (await Policy.find({ owner: employee.owner, archived: false, 'current.mustConfirm': true }).select('current.version current.departments').lean()).filter((p) => isFor(p.current, employee));
  if (!policies.length) return false;
  const confirmed = await PolicyAcknowledgement.find({ employee: employee._id }).select('policy version').lean();
  return policies.every((p) => confirmed.some((c) => String(c.policy) === String(p._id) && c.version === p.current.version));
}

async function tickSeen(owner) {
  const journeys = await Journey.find({ owner, status: 'active', steps: { $elemMatch: { title: { $in: TITLES }, doneAt: null } } }).lean();
  if (!journeys.length) return;
  const people = await Employee.find({ _id: { $in: journeys.map((j) => j.employee) } }).select('owner department manager probationEndsOn confirmedOn basicSalary bankAccountNumber companyEmail').lean();
  for (const j of journeys) {
    const employee = people.find((p) => String(p._id) === String(j.employee));
    if (!employee) continue;
    let updated;
    // Someone who unticked one by hand has their reasons, so it stays as they left it.
    for (const s of j.steps.filter((x) => !x.doneAt && !x.byHand && TITLES.includes(x.title))) {
      if (await done(s.title, employee)) updated = (await Journey.findOneAndUpdate({ _id: j._id, status: 'active', steps: { $elemMatch: { _id: s._id, doneAt: null } } }, { $set: { 'steps.$.doneAt': new Date(), 'steps.$.bySystem': true } }, { new: true })) || updated;
    }
    if (updated) await closeIfDone(updated, { _id: null });
  }
}

module.exports = { tickSeen };
