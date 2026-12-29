const mongoose = require('mongoose');

// One person's month. Results keep a copy of the KPI, so changing a target later does not change the past.
const performanceReviewSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    month: { type: String, required: true, match: [/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be YYYY-MM'] },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, min: 1, max: 5, default: null },
    comment: { type: String, trim: true, maxlength: 1000, default: '' },
    shared: { type: Boolean, default: false }, // the employee can see it in the portal
    results: [
      {
        _id: false,
        kpi: { type: mongoose.Schema.Types.ObjectId, ref: 'Kpi', required: true },
        name: { type: String, required: true },
        unit: { type: String, default: '' },
        target: { type: Number, required: true },
        better: { type: String, enum: ['higher', 'lower'], default: 'higher' },
        value: { type: Number, required: true, min: [0, 'A result cannot be negative'] },
      },
    ],
  },
  { timestamps: true }
);

performanceReviewSchema.index({ employee: 1, month: 1 }, { unique: true });
performanceReviewSchema.index({ owner: 1, month: 1 });

module.exports = mongoose.model('PerformanceReview', performanceReviewSchema);
