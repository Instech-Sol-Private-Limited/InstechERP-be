// An email that the ERP writes itself. No copy is kept in the Sent folder, because some of them carry a password.
const { deliver, load } = require('./client');
const { layout, toText } = require('./html');
const { companyFor } = require('./records');

// `write(company)` returns { subject, html }. `to` is { name, address }.
async function sendNotice({ owner, box, to, replyTo, write }) {
  const company = await companyFor(owner);
  const { subject, html } = write(company);
  const MailComposer = load('nodemailer/lib/mail-composer');
  const mail = new MailComposer({
    from: { name: company.name, address: box.address }, to, ...(replyTo && { replyTo }),
    subject, text: toText(html), html: layout(html, true, company), disableFileAccess: true, disableUrlAccess: true,
  }).compile();
  await deliver(box, { from: box.address, to: [to.address] }, await mail.build());
}

module.exports = { sendNotice };
