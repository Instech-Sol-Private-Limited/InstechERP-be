const MailTemplate = require('../../models/MailTemplate');
const Mailbox = require('../../models/Mailbox');
const { drop } = require('./client');

// Called when logins are deleted: their own mailbox is disconnected and they leave the shared ones.
// A shared mailbox stays, also with nobody left in it, so that it can be given to someone else.
async function forgetPeople(users) {
  if (!users.length) return;
  const own = await Mailbox.find({ shared: false, people: { $in: users } }).distinct('_id');
  await Mailbox.deleteMany({ _id: { $in: own } });
  own.forEach(drop);
  await Mailbox.updateMany({ people: { $in: users } }, { $pull: { people: { $in: users } } });
  await MailTemplate.deleteMany({ createdBy: { $in: users }, audience: 'me' });
}

module.exports = { forgetPeople };
