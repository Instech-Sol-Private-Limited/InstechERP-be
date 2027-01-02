// Anyone with a login can ask for money here and follow their own requests.
const express = require('express');
const Employee = require('../models/Employee');
const ExpenseRequest = require('../models/ExpenseRequest');
const { protect } = require('../middleware/auth');
const { startApproval } = require('../utils/approvals');
const { requestEvent, waitingEvent } = require('../utils/recordEvents');
const { isDateKey } = require('../utils/calendar');

const router = express.Router();
router.use(protect);

const FIELDS = ['title', 'category', 'amount', 'currency', 'date', 'vendor', 'receiptLink', 'note'];
const mine = (req) => ({ owner: req.companyOwnerId, requestedBy: req.user._id });

router.get('/', async (req, res, next) => {
  try {
    const rows = await ExpenseRequest.find(mine(req)).populate('steps.by', 'name').populate('expense', 'status').sort('-createdAt').lean();
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const data = Object.fromEntries(FIELDS.filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]]));
    if (!isDateKey(data.date)) return res.status(400).json({ success: false, message: 'Choose a date.' });
    const employee = req.user.employee && await Employee.findOne({ _id: req.user.employee, owner: req.companyOwnerId }).select('manager').lean();
    const request = await ExpenseRequest.create({
      ...data,
      buy: req.body.buy === true ? {} : null,
      ...mine(req),
      requesterName: req.user.name,
      employee: employee?._id || null,
      ...(await startApproval('expense', req.companyOwnerId, { employee, requester: req.user })),
    });
    const about = { owner: req.companyOwnerId, actor: req.user._id, employee };
    requestEvent('expense', 'requested', request, about);
    waitingEvent('expense', request, about);
    res.status(201).json({ success: true, data: request });
  } catch (err) { next(err); }
});

router.patch('/:id/cancel', async (req, res, next) => {
  try {
    if (!(await ExpenseRequest.exists({ _id: req.params.id, ...mine(req) }))) return res.status(404).json({ success: false, message: 'Request not found.' });
    const request = await ExpenseRequest.findOneAndUpdate({ _id: req.params.id, ...mine(req), status: 'pending' }, { $set: { status: 'cancelled', stage: null } }, { new: true });
    if (!request) return res.status(409).json({ success: false, message: 'Only waiting requests can be cancelled.' });
    res.json({ success: true, data: request });
  } catch (err) { next(err); }
});

module.exports = router;
