const mongoose = require('mongoose');

// Who sent what from the ERP, so that people who share a mailbox can tell. The text of the email is not kept.
const mailLogSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    mailbox: { type: mongoose.Schema.Types.ObjectId, ref: 'Mailbox', required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    messageId: { type: String, required: true },
    to: [String],
    subject: { type: String, default: '' },
  },
  { timestamps: true },
);

mailLogSchema.index({ mailbox: 1, messageId: 1 });

module.exports = mongoose.model('MailLog', mailLogSchema);
