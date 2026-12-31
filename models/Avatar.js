const mongoose = require('mongoose');

// The rank that management chose for one person. `person` is the employee record, or the login of somebody without one.
// Older documents also hold the avatar's face and pictures, which nothing reads any more.
const avatarSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    person: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    rank: { type: Number, min: 0, max: 4, default: null }, // null = it follows the job
  },
  { timestamps: true },
);
avatarSchema.index({ owner: 1 });

// The collection keeps its first name, so nothing has to be moved.
module.exports = mongoose.model('Avatar', avatarSchema, 'soldiers');
