const mongoose = require('mongoose');

const KINDS = ['scale', 'recommend', 'choice', 'text']; // 1 to 5, 0 to 10, one of several, free text

// The questions of an anonymous survey. Who answered is in SurveyTurnout and what was answered in SurveyTally. Nothing
// here changes when somebody answers, so the date of the last change gives nothing away either.
const surveySchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: [true, 'Give the survey a title'], trim: true, maxlength: 120 },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    questions: [
      {
        kind: { type: String, enum: KINDS, required: true },
        text: { type: String, required: [true, 'Write every question'], trim: true, maxlength: 200 },
        options: [{ type: String, trim: true, maxlength: 80 }],
      },
    ],
    departments: [{ type: String, trim: true, maxlength: 80 }], // empty = everyone
    closesOn: { type: String, required: true }, // YYYY-MM-DD, the last day to answer
    status: { type: String, enum: ['draft', 'open', 'closed'], default: 'draft' }, // closed: by hand, before the last day was over
    openedOn: { type: String, default: '' },
    invited: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
surveySchema.index({ owner: 1, status: 1, closesOn: 1 });

module.exports = mongoose.model('Survey', surveySchema);
module.exports.KINDS = KINDS;
