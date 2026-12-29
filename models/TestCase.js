const mongoose = require('mongoose');

const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// Something that is tested again and again on a project.
const testCaseSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    title: { type: String, required: [true, 'Say what is tested'], trim: true, maxlength: 200 },
    area: text(60),
    steps: text(3000),
    expected: text(1000),
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

testCaseSchema.index({ project: 1 });

module.exports = mongoose.model('TestCase', testCaseSchema);
