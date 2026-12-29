const mongoose = require('mongoose');
const { ASSIGNEES, KINDS } = require('../utils/hr/journeySteps');

// The company's own list of steps. Without one, the list in utils/hr/journeySteps.js is used.
const journeyTemplateSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: KINDS, required: true },
    steps: [
      {
        _id: false,
        title: { type: String, required: [true, 'Every step needs a title'], trim: true, maxlength: 200 },
        assignee: { type: String, enum: ASSIGNEES, required: true },
        // Days from the joining date or the last working day; negative means before it.
        day: { type: Number, required: true, min: -365, max: 365 },
      },
    ],
  },
  { timestamps: true },
);

journeyTemplateSchema.index({ owner: 1, kind: 1 }, { unique: true });

module.exports = mongoose.model('JourneyTemplate', journeyTemplateSchema);
