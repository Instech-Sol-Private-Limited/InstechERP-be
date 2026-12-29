const mongoose = require('mongoose');

const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship'];
const REASONS = ['new_role', 'replacement', 'project'];

// A position to fill. A manager's request goes to HR first; the Operations Manager opens it.
const jobOpeningSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: [true, 'Job title is required'], trim: true, maxlength: 90 },
    designation: { type: mongoose.Schema.Types.ObjectId, ref: 'Designation', default: null }, // what the person becomes when hired
    department: { type: String, trim: true, maxlength: 80, default: '' },
    manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // the team it is for
    positions: { type: Number, min: 1, max: 100, default: 1 },
    employmentType: { type: String, enum: EMPLOYMENT_TYPES, default: 'full_time' },
    location: { type: String, trim: true, maxlength: 80, default: '' },
    reason: { type: String, enum: REASONS, default: 'new_role' },
    why: { type: String, trim: true, maxlength: 1000, default: '' },
    description: { type: String, trim: true, maxlength: 10000, default: '' },
    // What every interviewer scores, decided before the first interview.
    criteria: [{ type: String, trim: true, maxlength: 80 }],
    neededBy: { type: String, default: '', match: [/^(\d{4}-\d{2}-\d{2})?$/, 'Choose a date'] },
    // Salary figures: see utils/salaryAccess.js.
    salaryMin: { type: Number, min: 0, default: null },
    salaryMax: { type: Number, min: 0, default: null },
    status: { type: String, enum: ['with_hr', 'with_operations', 'open', 'paused', 'filled', 'closed', 'rejected'], required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    answer: { type: String, trim: true, maxlength: 500, default: '' },
    openedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

jobOpeningSchema.index({ owner: 1, status: 1 });

module.exports = mongoose.model('JobOpening', jobOpeningSchema);
Object.assign(module.exports, { EMPLOYMENT_TYPES, REASONS });
