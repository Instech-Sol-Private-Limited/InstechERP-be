// The mail services a mailbox can be with. Only these, so that nobody can make the server connect elsewhere.
// Addresses: hostinger.com/support, "How to get email account configuration details for Hostinger Email".
module.exports = {
  hostinger: { label: 'Hostinger Email', imap: { host: 'imap.hostinger.com', port: 993 }, smtp: { host: 'smtp.hostinger.com', port: 465 } },
  titan: { label: 'Titan Email (by Hostinger)', imap: { host: 'imap.titan.email', port: 993 }, smtp: { host: 'smtp.titan.email', port: 465 } },
};
