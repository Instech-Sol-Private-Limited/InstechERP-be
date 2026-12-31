const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };

// Thanks from a colleague, or something learned or taught that a manager confirms.
const recognitionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['thanks', 'skill', 'course', 'teach'], required: [true, 'Choose what it is'] },
    person: { type: mongoose.Schema.Types.ObjectId, required: true }, // who gets the points
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: [true, 'Write a few words about it'], trim: true, minlength: [5, 'Write a few words about it'], maxlength: 200 },
    day: { ...day, required: true },
    status: { type: String, enum: ['waiting', 'confirmed', 'declined'], default: 'waiting' },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    answeredOn: day,
  },
  { timestamps: true },
);
recognitionSchema.index({ owner: 1, status: 1, answeredOn: 1 });
recognitionSchema.index({ by: 1, day: 1 });

module.exports = mongoose.model('Recognition', recognitionSchema);
