const mongoose = require('mongoose');

const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });
const link = { ...text(300), match: [/^(https?:\/\/\S+)?$/, 'A link starts with https://'] };

// What a developer needs on the first day of a project, and how its code is handled.
const techSheetSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, unique: true },
    repository: link,
    testSite: link,
    liveSite: link,
    stack: text(300),
    setup: text(4000),
    branches: text(1000), // how code gets from a developer to the live site
    reviewRequired: { type: Boolean, default: false }, // no task is handed in without an approved code review
  },
  { timestamps: true },
);

module.exports = mongoose.model('TechSheet', techSheetSchema);
