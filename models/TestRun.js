const mongoose = require('mongoose');

const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });
const RESULTS = ['open', 'pass', 'fail', 'blocked'];

// One round of testing. It keeps a copy of each test, so changing a test later does not change the past.
const testRunSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    release: { type: mongoose.Schema.Types.ObjectId, ref: 'Release', default: null },
    title: { type: String, required: [true, 'Give the test run a name'], trim: true, maxlength: 120 },
    where: text(300),
    results: [{
      title: { type: String, required: true },
      area: text(60),
      steps: text(3000),
      expected: text(1000),
      result: { type: String, enum: RESULTS, default: 'open' },
      note: text(1000),
      bug: { type: mongoose.Schema.Types.ObjectId, ref: 'ProjectTask', default: null },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

testRunSchema.index({ project: 1, createdAt: -1 });
testRunSchema.index({ release: 1 });

module.exports = mongoose.model('TestRun', testRunSchema);
module.exports.RESULTS = RESULTS;
