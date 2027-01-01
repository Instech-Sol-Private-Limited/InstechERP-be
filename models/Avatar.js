const mongoose = require('mongoose');

// What one person's card looks like, and the rank that management chose for them. `person` is the employee record, or the login
// of somebody without one. Older documents also hold the face and pictures of the 3D avatars, which nothing reads any more.
const avatarSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    person: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    rank: { type: Number, min: 0, max: 4, default: null }, // null = it follows the job
    art: { type: mongoose.Schema.Types.Mixed, default: null }, // checked by utils/avatars/art.js; the photo itself never reaches the server
    look: { type: String, default: null }, // the ready 3D avatar somebody had chosen earlier
  },
  { timestamps: true, minimize: false },
);
avatarSchema.index({ owner: 1 });

// The collection keeps its first name, so nothing has to be moved.
module.exports = mongoose.model('Avatar', avatarSchema, 'soldiers');
