const mongoose = require('mongoose');

const ref = (model) => ({ type: mongoose.Schema.Types.ObjectId, ref: model, default: null });
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// A developer asks a colleague to read their code. Every time it is asked again a round is added.
const codeReviewSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    task: ref('ProjectTask'),
    title: { type: String, required: [true, 'Say what the change is'], trim: true, maxlength: 200 },
    link: { type: String, required: [true, 'Add the link to the code'], trim: true, maxlength: 500, match: [/^https?:\/\/\S+$/, 'A link starts with https://'] },
    about: text(2000), // what the reviewer has to know
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reviewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: [true, 'Choose who reviews it'] },
    status: { type: String, enum: ['waiting', 'changes', 'approved', 'cancelled'], default: 'waiting' },
    rounds: [{ _id: false, askedAt: { type: Date, required: true }, answerBy: { type: String, required: true }, answeredAt: { type: Date, default: null }, by: ref('User'), ok: { type: Boolean, default: null }, note: text(4000) }],
    closedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

codeReviewSchema.index({ project: 1, status: 1 });
codeReviewSchema.index({ reviewer: 1, status: 1 });
codeReviewSchema.index({ task: 1, status: 1 });

module.exports = mongoose.model('CodeReview', codeReviewSchema);
