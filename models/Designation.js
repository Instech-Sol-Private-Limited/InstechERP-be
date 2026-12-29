const mongoose = require('mongoose');
const { ROLES } = require('../utils/roles');
const { AREAS, LEVELS } = require('../utils/development/areas');
const { WORK } = require('../utils/projects/work');

const keyOf = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

// A job in the company. It decides the role a person signs in with and, for the development team, what they can open.
const designationSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Give the designation a name'], trim: true, maxlength: 60 },
    key: { type: String, required: true }, // the name in small letters, so there is one of each
    department: { type: String, trim: true, maxlength: 80, default: '' },
    about: { type: String, trim: true, maxlength: 300, default: '' },
    role: { type: String, enum: { values: ROLES.filter((r) => r !== 'superadmin'), message: 'Choose a role' }, required: [true, 'Choose a role'] },
    work: [{ type: String, enum: { values: WORK, message: 'Choose the work from the list' } }],
    access: Object.fromEntries(AREAS.map((a) => [a, { type: String, enum: LEVELS, default: 'none' }])),
    active: { type: Boolean, default: true }, // off = nobody new gets it
  },
  { timestamps: true },
);

designationSchema.pre('validate', function (next) {
  this.name = String(this.name || '').trim().replace(/\s+/g, ' ');
  this.key = keyOf(this.name);
  next();
});
designationSchema.index({ owner: 1, key: 1 }, { unique: true });

module.exports = mongoose.model('Designation', designationSchema);
module.exports.keyOf = keyOf;
