const mongoose = require('mongoose');

// Something a manager measures every month for each person on the team.
const kpiSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'KPI name is required'], trim: true, maxlength: 80 },
    unit: { type: String, trim: true, maxlength: 20, default: '' },
    target: { type: Number, required: [true, 'Target is required'], min: [0, 'Target cannot be negative'] },
    better: { type: String, enum: ['higher', 'lower'], default: 'higher' },
  },
  { timestamps: true }
);

kpiSchema.index({ owner: 1, manager: 1 });

module.exports = mongoose.model('Kpi', kpiSchema);
