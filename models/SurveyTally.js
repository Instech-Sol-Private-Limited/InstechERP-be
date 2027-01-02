const mongoose = require('mongoose');

// What was answered, added up as the answers come in. There is no record of a single answer sheet, so nobody can see which
// answers belong together, and none of who wrote them. Texts are kept in the order of the alphabet. It is never in the
// activity log.
const surveyTallySchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    survey: { type: mongoose.Schema.Types.ObjectId, ref: 'Survey', required: true },
    answers: { type: Number, default: 0 },
    counts: { type: mongoose.Schema.Types.Mixed, default: {} }, // { question: { answer: how often } }
    texts: { type: mongoose.Schema.Types.Mixed, default: {} }, // { question: [text] }
  },
  { minimize: false },
);
surveyTallySchema.index({ survey: 1 }, { unique: true });

module.exports = mongoose.model('SurveyTally', surveyTallySchema);
