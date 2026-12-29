const mongoose = require('mongoose');
const { STAGES, DEFAULT_FLOW } = require('../utils/approvalStages');

const stageList = (fallback) => ({
  type: [{ type: String, enum: STAGES }],
  default: () => [...fallback],
  validate: { validator: (list) => list.length > 0 && new Set(list).size === list.length, message: 'Choose at least one approval step' },
});

// The steps a new request goes through. Requests already on their way keep the steps they started with.
const approvalFlowSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    leave: stageList(DEFAULT_FLOW.leave),
    expense: stageList(DEFAULT_FLOW.expense),
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ApprovalFlow', approvalFlowSchema);
