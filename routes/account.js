// Everybody's own account: who they are at the company, their details, their picture. Works for a login without an
// employee record too, which then has nothing to show about the job.
const express = require('express');
const DeveloperSkill = require('../models/DeveloperSkill');
const Employee = require('../models/Employee');
const EmployeeAsset = require('../models/EmployeeAsset');
const Picture = require('../models/Picture');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { isDateKey, todayKey } = require('../utils/calendar');
const { fail, route } = require('../utils/hr/access');
const { shiftFor } = require('../utils/shifts');

const router = express.Router();
router.use(protect);

const JOB = 'employeeName designation department supervisor manager workLocation worksRemotely dateOfJoining employmentType probationEndsOn confirmedOn basicSalary status shift owner';
const PERSONAL = ['contactNumber', 'address', 'birthday', 'emergencyName', 'emergencyPhone'];
const LENGTH = { contactNumber: 40, address: 300, birthday: 10, emergencyName: 90, emergencyPhone: 40 };
const ownRecord = (req) => (req.user.employee ? { _id: req.user.employee, owner: req.companyOwnerId } : null);

router.get('/', route(async (req) => {
  const own = ownRecord(req);
  const employee = own && (await Employee.findOne(own).select(`${JOB} ${PERSONAL.join(' ')} email cnic bankName bankAccountNumber bankAccountTitle`).populate('manager', 'name').lean());
  if (!employee) return { job: null, personal: null };
  const mine = { owner: req.companyOwnerId, employee: employee._id };
  const [shift, assets, skills] = await Promise.all([
    shiftFor(employee),
    EmployeeAsset.find({ ...mine, returnedOn: null }).select('name tag givenOn').sort('givenOn').lean(),
    DeveloperSkill.find(mine).select('name level confirmed').sort('-confirmed name').lean(),
  ]);
  const { basicSalary, bankAccountNumber, bankName, bankAccountTitle, cnic, email, ...rest } = employee;
  const personal = Object.fromEntries(PERSONAL.map((k) => [k, rest[k] || '']));
  return {
    job: {
      designation: rest.designation, department: rest.department, manager: rest.manager?.name || rest.supervisor || '', workLocation: rest.worksRemotely ? 'Works remotely' : rest.workLocation,
      joined: rest.dateOfJoining, employmentType: rest.employmentType, probationEndsOn: rest.confirmedOn ? null : rest.probationEndsOn, active: rest.status === 'active',
      shift: shift && { name: shift.name, startTime: shift.startTime, endTime: shift.endTime, workingDays: shift.workingDays },
    },
    personal,
    email,
    salary: basicSalary || 0,
    // Enough to recognise the account, and no more.
    bank: bankAccountNumber ? { name: bankName, title: bankAccountTitle, ending: bankAccountNumber.replace(/\s/g, '').slice(-4) } : null,
    hasCnic: !!cnic,
    assets,
    skills,
  };
}));

router.patch('/', route(async (req) => {
  const own = ownRecord(req);
  if (!own) throw fail(404, 'Your login is not linked to an employee record.');
  const changes = {};
  for (const key of PERSONAL) {
    if (req.body[key] === undefined) continue;
    const value = String(req.body[key] ?? '').trim();
    if (value.length > LENGTH[key]) throw fail(400, 'That is too long.');
    changes[key] = value;
  }
  if (changes.birthday && (!isDateKey(changes.birthday) || changes.birthday >= todayKey())) throw fail(400, 'Check the birthday.');
  const saved = await Employee.updateOne(own, { $set: changes }, { runValidators: true });
  if (!saved.matchedCount) throw fail(404, 'Your employee record was not found.');
  return null;
}));

// Pictures by the names that lists show. Two people with one name keep their initials, so nobody wears the wrong face.
router.get('/pictures', route(async (req) => {
  const pictures = await Picture.find({ owner: req.companyOwnerId }).populate({ path: 'user', select: 'name employee', populate: { path: 'employee', select: 'employeeName' } }).lean();
  const seen = new Map();
  for (const { user, image } of pictures) for (const name of new Set([user?.name, user?.employee?.employeeName].filter(Boolean))) seen.set(name, seen.has(name) ? null : image);
  const names = [...seen.keys()];
  const [logins, people] = await Promise.all([
    User.find({ $or: [{ companyOwner: req.companyOwnerId }, { _id: req.companyOwnerId }], name: { $in: names } }).select('name employee').lean(),
    Employee.find({ owner: req.companyOwnerId, employeeName: { $in: names } }).select('employeeName').lean(),
  ]);
  const holders = {};
  const add = (name, id) => (holders[name] = holders[name] || new Set()).add(String(id));
  logins.forEach((l) => add(l.name, l.employee || l._id));
  people.forEach((p) => add(p.employeeName, p._id));
  return Object.fromEntries([...seen].filter(([name, image]) => image && holders[name]?.size === 1));
}));

const IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
router.put('/picture', route(async (req) => {
  const { image } = req.body;
  if (typeof image !== 'string' || image.length > 80000 || !IMAGE.test(image)) throw fail(400, 'Choose a JPG, PNG or WebP picture.');
  await Picture.findOneAndUpdate({ user: req.user._id }, { owner: req.companyOwnerId, image }, { upsert: true, runValidators: true });
  return null;
}));

router.delete('/picture', route(async (req) => {
  await Picture.deleteOne({ user: req.user._id });
  return null;
}));

module.exports = router;
