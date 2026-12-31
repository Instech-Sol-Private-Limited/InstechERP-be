const mongoose = require('mongoose');

const LOOKS = ['smith', 'rafe', 'theo', 'omar', 'iris', 'noor', 'sage', 'amal'];

// How one person's soldier looks. `person` is the employee record, or the login of somebody without one.
const soldierSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    person: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    look: { type: String, enum: [null, ...LOOKS], default: null },
    rank: { type: Number, min: 0, max: 4, default: null }, // chosen by management; null = it follows the job
    // A drawn face. The photo it was made from never reaches the server.
    face: { type: mongoose.Schema.Types.Mixed, default: null },
    // Pictures of that face in armour, made on its owner's device: the head, and one for each suit.
    shots: { type: { _id: false, rank: Number, head: String, suits: [String] }, default: null },
  },
  { timestamps: true, minimize: false },
);
soldierSchema.index({ owner: 1 });

module.exports = mongoose.model('Soldier', soldierSchema);
module.exports.LOOKS = LOOKS;
