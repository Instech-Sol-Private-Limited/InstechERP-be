// HR and Accounts give a document to employees: in their portal, and by email when a mailbox is connected.
const express = require('express');
const DeskRequest = require('../../models/DeskRequest');
const Employee = require('../../models/Employee');
const Mailbox = require('../../models/Mailbox');
const { fail, findDocument, route, runsAccounts, runsHr, same } = require('../../utils/documents/access');
const { DESK_NAME, OPEN, deskEvent, moveOn } = require('../../utils/desk');
const { readUpload } = require('../../utils/documents/files');
const { defaultPaper } = require('../../utils/documents/paper');
const store = require('../../utils/documents/store');
const { escapeHtml } = require('../../utils/mail/html');
const { sendMail } = require('../../utils/mail/send');
const { tellEmployees } = require('../../utils/notify');
const { isSecure } = require('../../utils/requestOrigin');

const router = express.Router({ mergeParams: true });
const MOST = 200;

async function email(req, { employees, name, data, subject, message }) {
  if (!isSecure(req)) throw fail(403, 'Email only works when the ERP is opened on its secure https address.');
  const box = await Mailbox.findOne({ _id: req.body.box, owner: req.companyOwnerId, people: req.user._id }).select('+secret').lean();
  if (!box) throw fail(404, 'Choose one of your mailboxes.');
  const people = employees.filter((e) => e.email).map((e) => ({ name: e.employeeName, address: e.email }));
  if (!people.length) throw fail(400, 'None of them has an email address in the ERP.');
  const html = `${(message || `${subject} is attached.`).split(/\r?\n/).map((l) => `<p>${escapeHtml(l) || '<br>'}</p>`).join('')}<p>You also find it in the ERP under My account, My documents.</p>`;
  // Several people do not see each other's addresses.
  const to = people.length === 1 ? { to: people } : { to: [{ name: box.name, address: box.address }], bcc: people };
  const { rejected } = await sendMail({ box, user: req.user, companyOwnerId: req.companyOwnerId, body: { ...to, subject, html, branded: true, files: [{ name, data: data.toString('base64') }] } });
  return people.filter((p) => !rejected.includes(p.address)).map((p) => p.address);
}

router.post('/send', route(async (req) => {
  const document = await findDocument(req, true);
  if (!runsHr(req.user) && !runsAccounts(req.user)) throw fail(403, 'Only HR and Accounts can send documents to employees.');
  const ids = [...new Set([].concat(req.body.employees || []).map(String))].filter((id) => /^[a-f\d]{24}$/i.test(id));
  if (ids.length > MOST) throw fail(400, `Choose at most ${MOST} people at once.`);
  // What is about one person never goes to somebody else by accident.
  if (document.about === 'employee' && ids.some((id) => !same(id, document.record))) throw fail(400, `This document is about ${document.recordName}, so it can only go to them.`);
  if (document.about !== 'employee' && (document.pay || !['none', 'employee'].includes(document.about))) throw fail(400, 'This document is not about an employee, so it cannot be sent to one.');
  const employees = await Employee.find({ _id: { $in: ids }, owner: req.companyOwnerId }).select('employeeName email').lean();
  if (!employees.length) throw fail(400, 'Choose at least one person.');
  const message = String(req.body.message || '').trim().slice(0, 1000);

  // A written document is sent as the PDF that the browser made of it.
  const { data, meta } = document.kind === 'file' ? { data: await store.get(document.file.key), meta: document.file } : readUpload(req.body.file);
  if (document.kind === 'written' && meta.type !== 'pdf') throw fail(400, 'The PDF could not be made. Please try again.');
  const at = new Date();
  const kept = [];
  // Each has their own copy, so that taking one back leaves the others.
  for (const e of employees) kept.push({ employee: e._id, key: await store.put(data), name: meta.name, size: data.length, message, by: req.user._id, at, emailed: false }); // eslint-disable-line no-await-in-loop
  // What somebody was given does not change any more.
  const final = document.status === 'final' ? {} : { status: 'final', finalBy: req.user._id, finalAt: at, ...(document.letterhead === 'default' && { letterhead: (await defaultPaper(req.companyOwnerId)) || 'none' }) };
  await document.constructor.updateOne({ _id: document._id }, { $set: final, $push: { sends: { $each: kept } } });

  const desk = runsHr(req.user) && document.area !== 'accounts' ? 'hr' : 'accounts';
  await tellEmployees(req.companyOwnerId, employees.map((e) => e._id), { title: `${DESK_NAME[desk]} sent you "${document.name}"`, message, link: '/portal?tab=documents' });

  // The question this answers is finished with it.
  let finished = false;
  if (document.request) {
    const request = await DeskRequest.findOne({ _id: document.request, owner: req.companyOwnerId, employee: { $in: ids }, desk, status: { $in: OPEN } }).select('_id employee').lean();
    if (request && !(req.user.role !== 'superadmin' && same(req.user.employee, request.employee))) {
      const done = await moveOn({ _id: request._id }, OPEN, { user: req.user, side: 'staff', status: 'done', message: { text: message, link: '', files: [{ document: document._id, name: document.name }] } }).catch(() => null);
      finished = !!done;
      if (done) deskEvent('done', done, req.user, employees[0]);
    }
  }

  // They have it already, so an email that fails is told, and is no reason to send everything again.
  let emailed = [];
  let problem = '';
  if (req.body.email === true) {
    try {
      emailed = await email(req, { employees, name: meta.name, data, subject: String(req.body.subject || '').trim() || document.name, message });
      const reached = employees.filter((e) => emailed.includes(e.email)).map((e) => e._id);
      await document.constructor.updateOne({ _id: document._id }, { $set: { 'sends.$[s].emailed': true } }, { arrayFilters: [{ 's.at': at, 's.employee': { $in: reached } }] });
    } catch (err) {
      if (!err.status) console.error('Documents, email:', err);
      problem = err.status ? err.message : 'The email could not be sent.';
    }
  }
  return { sent: employees.length, emailed: emailed.length, without: req.body.email === true ? employees.filter((e) => !e.email).map((e) => e.employeeName) : [], problem, finished };
}, 201));

// Takes it out of somebody's portal again.
router.delete('/sends/:send', route(async (req) => {
  const document = await findDocument(req, true);
  const send = document.sends.id(req.params.send);
  if (!send) throw fail(404, 'This was taken back already.');
  await document.constructor.updateOne({ _id: document._id }, { $pull: { sends: { _id: send._id } } });
  await store.remove(send.key);
}));

module.exports = router;
