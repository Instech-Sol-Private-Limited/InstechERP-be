const mongoose = require('mongoose');

// 0 = wants to learn it, 1 = with help, 2 = on their own, 3 = can teach it.
const level = { type: Number, min: 0, max: 3 };

const developerSkillSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    name: { type: String, required: [true, 'Name the skill'], trim: true, maxlength: 60 },
    key: { type: String, required: true }, // the name in small letters, so a skill is listed once
    level: { ...level, required: [true, 'Choose a level'] }, // what the developer says
    confirmed: { ...level, default: null }, // what their manager says
    confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    confirmedOn: { type: String, default: null }, // the first time, which is when it gives points
  },
  { timestamps: true },
);

developerSkillSchema.index({ employee: 1, key: 1 }, { unique: true });
developerSkillSchema.index({ owner: 1, key: 1 });

module.exports = mongoose.model('DeveloperSkill', developerSkillSchema);
