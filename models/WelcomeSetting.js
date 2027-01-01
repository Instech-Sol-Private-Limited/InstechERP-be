const mongoose = require('mongoose');

// What HR needs to give somebody who joins a company email and an invite to Slack.
const welcomeSettingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    hostingerKey: { type: String, select: false }, // the API key, encrypted (utils/mail/secrets.js)
    orderId: { type: String, default: '' }, // the email plan at Hostinger that new mailboxes are made in
    domain: { type: String, default: '' },
    slackLink: { type: String, default: '' },
    slackLinkUntil: { type: String, default: '' }, // YYYY-MM-DD, the last day it works. Empty = it does not run out
  },
  { timestamps: true },
);

module.exports = mongoose.model('WelcomeSetting', welcomeSettingSchema);
