const mongoose = require('mongoose');

// An email account of the company that is opened inside the ERP. The mail itself stays on the mail server.
const mailboxSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    address: { type: String, required: [true, 'Enter the email address'], trim: true, lowercase: true, maxlength: 120, match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a complete email address'] },
    name: { type: String, required: [true, 'Enter the name people see'], trim: true, maxlength: 80 },
    provider: { type: String, default: 'hostinger' }, // a key of utils/mail/providers.js
    // Personal: connected by its owner, who is the only one in `people`. Shared: given to `people` by the Super Admin or the Operations Manager.
    shared: { type: Boolean, default: false },
    people: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // Set when the ERP made this mailbox for somebody. `people` is empty until that person has a login.
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    hostingerId: { type: String, default: '' }, // lets the ERP change its password at Hostinger
    passwordSetAt: { type: Date, default: null }, // when the ERP last set it there
    ownPassword: { type: Boolean, default: false }, // its owner chose the password, so the ERP never sends it to anybody
    signature: { type: String, trim: true, maxlength: 1000, default: '' },
    secret: { type: String, required: true, select: false }, // the password, encrypted (utils/mail/secrets.js)
    needsPassword: { type: Boolean, default: false }, // the mail server or the key no longer accepts what is saved
  },
  { timestamps: true },
);

mailboxSchema.index({ owner: 1, address: 1 }, { unique: true });
mailboxSchema.index({ people: 1 });

module.exports = mongoose.model('Mailbox', mailboxSchema);
