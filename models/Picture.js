const mongoose = require('mongoose');

// The small picture somebody chose for their account. Kept apart from the login, which is read on every request.
const pictureSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    image: { type: String, required: true }, // a data: address
  },
  { timestamps: true },
);

pictureSchema.index({ owner: 1 });

module.exports = mongoose.model('Picture', pictureSchema);
