const mongoose = require('mongoose');

const day = { type: String, default: '' }; // YYYY-MM-DD
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// One course or learning goal of one person. Given to five people, it is five records.
const trainingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    title: { type: String, required: [true, 'Say what it is called'], trim: true, maxlength: 120 },
    kind: { type: String, enum: ['course', 'workshop', 'certificate', 'reading'], default: 'course' },
    provider: { type: String, trim: true, maxlength: 120, default: '' },
    link: { type: String, trim: true, maxlength: 500, default: '' },
    startOn: day,
    dueOn: day,
    note: { type: String, trim: true, maxlength: 1000, default: '' }, // for the employee
    // For planning only. What was really paid is a bill or an expense in Accounts.
    cost: { type: Number, min: [0, 'The cost cannot be negative'], default: null },
    currency: { type: String, enum: ['PKR', 'USD'], default: 'PKR' },
    // asked: the employee wants it. finished: says the employee, and somebody still has to confirm it.
    status: { type: String, enum: ['asked', 'declined', 'planned', 'started', 'finished', 'confirmed'], required: true },
    why: { type: String, trim: true, maxlength: 500, default: '' }, // from the employee who asked
    answer: { type: String, trim: true, maxlength: 500, default: '' }, // why not, or what is still missing
    answeredBy: user,
    startedOn: day,
    finishedOn: day,
    certificateLink: { type: String, trim: true, maxlength: 500, default: '' },
    certificateExpiresOn: day,
    confirmedOn: day,
    confirmedBy: user,
    createdBy: user,
  },
  { timestamps: true },
);
trainingSchema.index({ owner: 1, status: 1, dueOn: 1 });
trainingSchema.index({ employee: 1, status: 1 });

module.exports = mongoose.model('Training', trainingSchema);
