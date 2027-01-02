const mongoose = require('mongoose');
const { ROLES } = require('../utils/roles');

const mailTemplateSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    standard: { type: String, default: null }, // the key of the one in utils/mail/starters.js that this takes the place of
    name: { type: String, required: [true, 'Give the template a name'], trim: true, maxlength: 80 },
    subject: { type: String, trim: true, maxlength: 200, default: '' },
    html: { type: String, required: [true, 'Write the text of the email'], maxlength: 50000 },
    about: { type: String, default: 'none' }, // whose details it is filled with, a key of utils/mail/records.js
    branded: { type: Boolean, default: false }, // sent under the company's name
    // me: only its author. roles: the roles below. everyone: all who have a login.
    audience: { type: String, enum: ['me', 'roles', 'everyone'], default: 'me' },
    roles: [{ type: String, enum: ROLES }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

mailTemplateSchema.index({ owner: 1, name: 1 });

module.exports = mongoose.model('MailTemplate', mailTemplateSchema);
