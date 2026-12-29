const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Employee = require('../models/Employee');
const { protect, requirePermission } = require('../middleware/auth');
const { containsText } = require('../utils/query');

// Salary, bank and identity details are for HR and admins only.
const DIRECTORY_FIELDS = 'employeeName designation department supervisor workLocation status';
const blockProjectManagers = (req, res, next) => {
  if (req.user.role === 'project_manager') return res.status(403).json({ success: false, message: 'Project managers can only view the employee directory.' });
  next();
};

router.use(protect, requirePermission('employees'));

router.get('/', async (req, res, next) => {
  try {
    const { status, q, sort = 'employeeName' } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (q) filter.$or = [{ employeeName: containsText(q) }, { designation: containsText(q) }, { department: containsText(q) }];
    const query = Employee.find(filter).sort(sort).lean();
    if (req.user.role === 'project_manager') query.select(DIRECTORY_FIELDS);
    const employees = await query;
    res.json({ success: true, data: employees });
  } catch (err) { next(err); }
});

router.post('/', blockProjectManagers, [body('employeeName').trim().notEmpty().withMessage('Employee name is required')], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const employee = await Employee.create({ ...req.body, owner: req.companyOwnerId });
    res.status(201).json({ success: true, data: employee });
  } catch (err) { next(err); }
});

router.patch('/:id', blockProjectManagers, async (req, res, next) => {
  try {
    const allowed = ['employeeName','contactNumber','email','cnic','designation','department','supervisor','workLocation','dateOfJoining','bankName','bankAccountNumber','bankAccountTitle','basicSalary','status','notes'];
    const updates = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });
    const employee = await Employee.findOneAndUpdate({ _id: req.params.id, owner: req.companyOwnerId }, updates, { new: true, runValidators: true });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    res.json({ success: true, data: employee });
  } catch (err) { next(err); }
});

router.delete('/:id', blockProjectManagers, async (req, res, next) => {
  try {
    const employee = await Employee.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    res.json({ success: true, message: 'Employee deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
