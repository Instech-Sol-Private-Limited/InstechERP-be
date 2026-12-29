const mongoose = require('mongoose');

// Always asked in this order.
const STAGES = ['manager', 'hr', 'accounts', 'operations'];
const DEFAULT_FLOW = { leave: ['manager', 'hr', 'operations'], expense: ['manager', 'accounts', 'operations'], attendance: ['manager'], payroll: ['accounts', 'operations'] };
const KINDS = Object.keys(DEFAULT_FLOW);
// Managers may not see salaries, so a question about one never reaches them.
const allowedStages = (kind) => (kind === 'payroll' ? STAGES.filter((s) => s !== 'manager') : STAGES);
// The manager step belongs to the employee's own manager, the others to a role.
const STAGE_ROLE = { hr: 'hr', accounts: 'accountant', operations: 'operations_manager' };

// Fields shared by everything that needs approval. `stage` is the step being waited for.
const approvalFields = {
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending' },
  stage: { type: String, enum: [...STAGES, null], default: null },
  steps: [
    {
      _id: false,
      stage: { type: String, enum: STAGES, required: true },
      status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      at: { type: Date, default: null },
      comment: { type: String, trim: true, maxlength: 500, default: '' },
    },
  ],
};

module.exports = { STAGES, KINDS, allowedStages, DEFAULT_FLOW, STAGE_ROLE, approvalFields };
