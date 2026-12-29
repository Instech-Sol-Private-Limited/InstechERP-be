// The jobs in the company, and what each of them can use. HR picks from the list; the Operations Manager and the Super Admin change it.
const express = require('express');
const Designation = require('../models/Designation');
const Employee = require('../models/Employee');
const JobOpening = require('../models/JobOpening');
const User = require('../models/User');
const { protect, restrictTo } = require('../middleware/auth');
const { fail, finalSay, pick, route, same } = require('../utils/hr/access');
const { designationsOf } = require('../utils/hr/designations');
const { followDesignation, setRole, teamOf } = require('../utils/hr/logins');
const { AREAS } = require('../utils/development/areas');
const { MANAGER_ROLES, STAFF_ROLES } = require('../utils/roles');

const router = express.Router();
router.use(protect, restrictTo('superadmin', ...STAFF_ROLES));

router.get('/', route(async (req) => designationsOf(req.companyOwnerId)));

router.use(finalSay);

// Who has each designation, and who still has none from the list.
router.get('/people', route(async (req) => {
  const people = await Employee.find({ owner: req.companyOwnerId, status: 'active' }).select('employeeName designation designationRef').sort('employeeName').lean();
  const logins = await User.find({ employee: { $in: people.map((p) => p._id) } }).select('employee role').lean();
  return people.map((p) => ({ ...p, role: logins.find((l) => same(l.employee, p))?.role || null }));
}));

const FIELDS = ['name', 'department', 'about', 'role', 'work', 'active'];
const read = (body) => {
  const values = pick(body, FIELDS);
  if (values.work) values.work = [...new Set([].concat(values.work))];
  if (body.access) for (const area of AREAS) if (body.access[area] !== undefined) values[`access.${area}`] = body.access[area];
  return values;
};
const nameTaken = (err) => { throw err.code === 11000 ? fail(409, 'There is already a designation with this name.') : err; };

router.post('/', route(async (req) => {
  await designationsOf(req.companyOwnerId);
  const designation = new Designation({ owner: req.companyOwnerId });
  designation.set(read(req.body));
  await designation.save().catch(nameTaken);
  return designation;
}, 201));

const findDesignation = async (req) => {
  const designation = await Designation.findOne({ _id: req.params.id, owner: req.companyOwnerId });
  if (!designation) throw fail(404, 'Designation not found.');
  return designation;
};

// A new name or role reaches everyone who has the designation. Their access is looked up on every request.
router.patch('/:id', route(async (req) => {
  const designation = await findDesignation(req);
  const before = { name: designation.name, role: designation.role };
  designation.set(read(req.body));
  await designation.validate();
  const holders = await Employee.find({ owner: req.companyOwnerId, designationRef: designation._id }).distinct('_id');
  let logins = [];
  if (designation.role !== before.role) {
    // Logins that were given another role by hand keep it, and nobody changes their own.
    logins = (await User.find({ employee: { $in: holders }, role: before.role })).filter((u) => !same(u, req.user));
    if (MANAGER_ROLES.includes(before.role) && !MANAGER_ROLES.includes(designation.role)) {
      for (const u of logins) if (await teamOf(u)) throw fail(409, `${u.name} still manages people. Give them another manager first.`);
    }
    if (await User.exists({ employee: { $in: holders }, 'accessRequest.role': { $ne: null } })) throw fail(409, 'A login with this designation is waiting for approval. Answer it first, under Approvals.');
  }
  await designation.save().catch(nameTaken);
  if (designation.name !== before.name) await Employee.updateMany({ designationRef: designation._id }, { designation: designation.name });
  for (const u of logins) await setRole(u, designation.role).save();
  return { changed: logins.length };
}));

router.delete('/:id', route(async (req) => {
  const designation = await findDesignation(req);
  const holders = await Employee.countDocuments({ designationRef: designation._id });
  if (holders) throw fail(409, `${holders} ${holders === 1 ? 'person has' : 'people have'} this designation. Give them another one first, or turn it off for new people.`);
  if ((await Designation.countDocuments({ owner: req.companyOwnerId })) === 1) throw fail(409, 'Keep at least one designation.');
  await designation.deleteOne();
  await JobOpening.updateMany({ designation: designation._id }, { designation: null });
  return null;
}));

// Gives the designation to someone who was added before the list existed.
router.post('/:id/people', route(async (req) => {
  const designation = await findDesignation(req);
  if (!designation.active) throw fail(409, 'This designation is turned off.');
  const employee = await Employee.findOne({ _id: req.body.employee, owner: req.companyOwnerId });
  if (!employee) throw fail(404, 'Employee not found.');
  const login = await followDesignation({ employee, designation, actor: req.user });
  employee.set({ designationRef: designation._id, designation: designation.name, department: employee.department || designation.department });
  await employee.save();
  return { login };
}));

module.exports = router;
