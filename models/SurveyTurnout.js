const mongoose = require('mongoose');

// Who was asked, and who has not answered yet. One record for the whole survey, with both lists in the order of the
// employee ids, so neither says when or in which order people answered. It is never in the activity log.
const surveyTurnoutSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  survey: { type: mongoose.Schema.Types.ObjectId, ref: 'Survey', required: true },
  people: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }],
  waiting: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }],
});
surveyTurnoutSchema.index({ survey: 1 }, { unique: true });
surveyTurnoutSchema.index({ people: 1 });

module.exports = mongoose.model('SurveyTurnout', surveyTurnoutSchema);
