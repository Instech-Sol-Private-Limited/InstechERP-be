const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Employee = require('../models/Employee');
const { protect, requirePermission } = require('../middleware/auth');

router.use(protect, requirePermission('employees'));

router.get('/', async (req, res, next) => {
  try {
    const { status, q, sort = 'employeeName' } = req.query;
    const filter = { owner: req.companyOwnerId };
    if (status) filter.status = status;
    if (q) filter.$or = [{ employeeName: new RegExp(q, 'i') }, { designation: new RegExp(q, 'i') }, { department: new RegExp(q, 'i') }];
    const employees = await Employee.find(filter).sort(sort).lean();
    res.json({ success: true, data: employees });
  } catch (err) { next(err); }
});

router.post('/', [body('employeeName').trim().notEmpty().withMessage('Employee name is required')], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const employee = await Employee.create({ ...req.body, owner: req.companyOwnerId });
    res.status(201).json({ success: true, data: employee });
  } catch (err) { next(err); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const allowed = ['employeeName','contactNumber','email','cnic','designation','department','supervisor','workLocation','dateOfJoining','bankName','bankAccountNumber','bankAccountTitle','basicSalary','status','notes'];
    const updates = {};
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });
    const employee = await Employee.findOneAndUpdate({ _id: req.params.id, owner: req.companyOwnerId }, updates, { new: true, runValidators: true });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    res.json({ success: true, data: employee });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const employee = await Employee.findOneAndDelete({ _id: req.params.id, owner: req.companyOwnerId });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found.' });
    res.json({ success: true, message: 'Employee deleted.' });
  } catch (err) { next(err); }
});

module.exports = router;
