const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const ref = (name) => ({ type: mongoose.Schema.Types.ObjectId, ref: name, default: null });

// A part of the price, and the point at which the client is asked for it. Developers and project managers never
// read these. Where it stands is worked out from the milestone, the invoice and the payment (utils/bd/stages.js).
const paymentStageSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    title: { type: String, required: [true, 'Say what the payment is for'], trim: true, maxlength: 200 },
    about: { type: String, trim: true, maxlength: 1000, default: '' },
    amount: { type: Number, required: [true, 'Enter the amount'], min: [0.01, 'Enter the amount'] },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'USD' },
    week: day, // the Monday of the week, for hours added from the time logs
    hours: { type: Number, min: 0, default: null }, // for hourly work
    milestone: { type: mongoose.Schema.Types.ObjectId, default: null }, // in the project's plan
    due: day, // only without a milestone; otherwise the milestone's date counts
    readyOn: day, // said by hand, when there is no milestone to wait for
    requestedOn: day,
    requestedBy: ref('User'),
    reminders: [{ _id: false, day, by: ref('User'), note: { type: String, trim: true, maxlength: 300 } }],
    invoice: ref('Invoice'), // for clients who pay directly
    payment: ref('Payment'), // for clients who pay through a platform
  },
  { timestamps: true },
);

paymentStageSchema.index({ owner: 1, project: 1 });

module.exports = mongoose.model('PaymentStage', paymentStageSchema);
