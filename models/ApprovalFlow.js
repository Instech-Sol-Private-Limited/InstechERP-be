const mongoose = require('mongoose');
const { DEFAULT_FLOW, allowedStages } = require('../utils/approvalStages');

const stageList = (kind) => ({
  type: [{ type: String, enum: allowedStages(kind) }],
  default: () => [...DEFAULT_FLOW[kind]],
  validate: { validator: (list) => list.length > 0 && new Set(list).size === list.length, message: 'Choose at least one approval step' },
});

// The steps a new request goes through. Requests already on their way keep the steps they started with.
const approvalFlowSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    leave: stageList('leave'),
    expense: stageList('expense'),
    attendance: stageList('attendance'),
    payroll: stageList('payroll'),
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ApprovalFlow', approvalFlowSchema);
