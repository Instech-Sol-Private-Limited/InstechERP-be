const mongoose = require('mongoose');

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

// Something the client wants on top of what was agreed.
// waiting (Operations decides) > approved (the client has to answer) > accepted or declined. Or rejected.
const changeRequestSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    title: { type: String, required: [true, 'Say what should change'], trim: true, maxlength: 160 },
    details: { type: String, trim: true, maxlength: 3000, default: '' },
    hours: { type: Number, min: 0, max: 5000, required: [true, 'Estimate the hours'] },
    extraDays: { type: Number, min: 0, max: 365, default: 0 }, // how far the deadline moves
    status: { type: String, enum: ['waiting', 'approved', 'accepted', 'declined', 'rejected'], default: 'waiting' },
    // Set by whoever approves it. Only people who see project prices may see it.
    price: { type: Number, min: 0, default: null },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'USD' },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    createdBy: user,
    decidedBy: user,
    decidedAt: { type: Date, default: null },
    answeredBy: user,
    answeredAt: { type: Date, default: null },
  },
  { timestamps: true },
);

changeRequestSchema.index({ owner: 1, status: 1 });
changeRequestSchema.index({ project: 1 });

module.exports = mongoose.model('ChangeRequest', changeRequestSchema);
