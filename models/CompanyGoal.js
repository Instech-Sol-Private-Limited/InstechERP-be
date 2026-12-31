const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'] };
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// Something the whole company wants to reach in a quarter. With a `measure` the ERP counts it (utils/founder/goals.js);
// without one, whoever leads it writes down where it stands.
const companyGoalSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    quarter: { type: String, required: true, match: [/^\d{4}-Q[1-4]$/, 'Choose a quarter'] },
    title: { type: String, required: [true, 'Write the goal'], trim: true, maxlength: 140 },
    why: { type: String, trim: true, maxlength: 500, default: '' },
    lead: user,
    measure: { type: String, default: '' },
    unit: { type: String, trim: true, maxlength: 20, default: '' },
    start: { type: Number, default: 0 },
    target: { type: Number, required: [true, 'Enter the number to reach'] },
    notes: [{ _id: false, day: { ...day, required: true }, by: user, value: { type: Number, default: null }, text: { type: String, trim: true, maxlength: 500, default: '' } }],
    dropped: { type: Boolean, default: false },
    createdBy: user,
  },
  { timestamps: true },
);

companyGoalSchema.index({ owner: 1, quarter: 1 });

module.exports = mongoose.model('CompanyGoal', companyGoalSchema);
