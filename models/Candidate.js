const mongoose = require('mongoose');

const STAGES = ['applied', 'screening', 'interview', 'assessment', 'offer', 'hired', 'rejected', 'withdrawn'];
const SOURCES = ['referral', 'linkedin', 'rozee', 'indeed', 'website', 'agency', 'university', 'walk_in', 'other'];
const RECOMMENDATIONS = ['strong_no', 'no', 'yes', 'strong_yes'];
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };
const link = (what) => ({ type: String, trim: true, maxlength: 500, default: '', match: [/^(https?:\/\/\S+)?$/i, `The ${what} link must start with http:// or https://`] });

const candidateSchema = new mongoose.Schema(
  {
    owner: { ...user, required: true },
    opening: { type: mongoose.Schema.Types.ObjectId, ref: 'JobOpening', required: true },
    name: { type: String, required: [true, 'Name is required'], trim: true, maxlength: 90 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120, default: '' },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    source: { type: String, enum: SOURCES, default: 'other' },
    referredBy: { type: String, trim: true, maxlength: 90, default: '' },
    cvLink: link('CV'),
    portfolioLink: link('portfolio'),
    noticeDays: { type: Number, min: 0, max: 365, default: null },
    expectedSalary: { type: Number, min: 0, default: null }, // salary figure
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    appliedOn: { type: String, required: true, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose the date they applied'] },
    stage: { type: String, enum: STAGES, default: 'applied' },
    stageReason: { type: String, trim: true, maxlength: 500, default: '' },
    stages: [{ _id: false, stage: { type: String, enum: STAGES }, at: Date, by: user }],
    interviews: [
      {
        at: { type: Date, required: [true, 'Choose when the interview is'] },
        title: { type: String, trim: true, maxlength: 80, default: 'Interview' },
        place: { type: String, trim: true, maxlength: 300, default: '' },
        interviewers: [user],
        status: { type: String, enum: ['planned', 'cancelled'], default: 'planned' },
      },
    ],
    // One per interviewer. Others' scorecards stay hidden until you have given your own.
    scorecards: [
      {
        _id: false,
        by: { ...user, required: true },
        at: Date,
        scores: [{ _id: false, criterion: { type: String, maxlength: 80 }, score: { type: Number, min: 1, max: 4 }, evidence: { type: String, trim: true, maxlength: 1000, default: '' } }],
        recommendation: { type: String, enum: RECOMMENDATIONS, required: [true, 'Choose a recommendation'] },
        notes: { type: String, trim: true, maxlength: 2000, default: '' },
      },
    ],
    offer: {
      status: { type: String, enum: ['none', 'waiting', 'approved', 'sent', 'accepted', 'declined'], default: 'none' },
      salary: { type: Number, min: 0, default: null }, // salary figure
      joiningDate: { type: String, default: '' },
      probationMonths: { type: Number, min: 0, max: 24, default: 3 },
      terms: { type: String, trim: true, maxlength: 2000, default: '' },
      comment: { type: String, trim: true, maxlength: 500, default: '' },
      preparedBy: { ...user, default: null },
      approvedBy: { ...user, default: null },
      answeredAt: { type: Date, default: null },
    },
    hiredAt: { type: Date, default: null },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
  },
  { timestamps: true },
);

candidateSchema.index({ owner: 1, opening: 1 });
candidateSchema.index({ owner: 1, stage: 1 });

module.exports = mongoose.model('Candidate', candidateSchema);
Object.assign(module.exports, { STAGES, SOURCES, RECOMMENDATIONS });
