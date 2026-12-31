const mongoose = require('mongoose');

const LOOKS = ['smith', 'rafe', 'theo', 'omar', 'iris', 'noor', 'sage', 'amal'];

// How one person's avatar looks. `person` is the employee record, or the login of somebody without one.
const avatarSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    person: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    look: { type: String, enum: [null, ...LOOKS], default: null },
    rank: { type: Number, min: 0, max: 4, default: null }, // chosen by management; null = it follows the job
    // A drawn face. The photo it was made from never reaches the server.
    face: { type: mongoose.Schema.Types.Mixed, default: null },
    // Pictures of that face, made on its owner's device: the head, and one in each suit. The work tool is laid over them,
    // so the pictures of the first version (kit 1, with a sword) are shown without it until they are made again.
    shots: { type: { _id: false, kit: { type: Number, default: 1 }, rank: Number, head: String, suits: [String] }, default: null },
  },
  { timestamps: true, minimize: false },
);
avatarSchema.index({ owner: 1 });

// The collection keeps its first name, so nothing has to be moved.
module.exports = mongoose.model('Avatar', avatarSchema, 'soldiers');
module.exports.LOOKS = LOOKS;
