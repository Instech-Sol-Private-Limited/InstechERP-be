const mongoose = require('mongoose');

// "When this happens, if these are true, do these steps." Checked by automation/validate.js before it is saved.
const automationSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Give the automation a name'], trim: true, maxlength: 80 },
    enabled: { type: Boolean, default: false },
    flow: { type: String }, // one that came with the ERP (automation/flows.js)
    template: { type: String, default: '' }, // the ready-made one it was turned on from
    trigger: {
      key: { type: String, required: true },
      config: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
    },
    match: { type: String, enum: ['all', 'any'], default: 'all' },
    conditions: { type: [mongoose.Schema.Types.Mixed], default: [] },
    steps: { type: [mongoose.Schema.Types.Mixed], default: [] },
    // Date and schedule automations: the last calendar day that has been dealt with.
    lastDay: { type: String, default: '' },
    runCount: { type: Number, default: 0 },
    failToldOn: { type: String, default: '' }, // the day on which somebody was last told that it failed
    lastRunAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, minimize: false }
);

automationSchema.index({ owner: 1, 'trigger.key': 1, enabled: 1 });
automationSchema.index({ owner: 1, flow: 1 }, { unique: true, partialFilterExpression: { flow: { $type: 'string' } } });

module.exports = mongoose.model('Automation', automationSchema);
