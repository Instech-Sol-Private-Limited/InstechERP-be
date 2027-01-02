// Requests between employees and HR, Accounts or Operations (models/DeskRequest.js).
const DeskRequest = require('../models/DeskRequest');
const { emitEvent } = require('./events');
const { fail } = require('./hr/access');
const { readLink } = require('./links');
const { tellDesk, tellEmployees } = require('./notify');

const DESK_NAME = { hr: 'HR', accounts: 'Accounts', operations: 'Operations' };
const DESK_PAGE = { hr: '/hr?tab=asks', accounts: '/accounts?tab=asks', operations: '/operations?tab=help' };
const OPEN = ['with_employee', 'with_staff'];

// `files` are documents that were checked before: [{ document, name }].
const readMessage = (body, required = true, files = []) => {
  const text = String(body.text || '').trim();
  const link = readLink(body.link);
  if (required && !text && !link && !files.length) throw fail(400, 'Write an answer or add a file.');
  return { text, link, files };
};

const deskEvent = (what, request, actor, employee) =>
  emitEvent(`requests.desk.${what}`, { owner: request.owner, actor: actor._id, employee: request.employee, record: { kind: 'desk', id: request._id, label: request.title, link: DESK_PAGE[request.desk] }, data: { desk: request.desk, topic: request.topic, dueDate: request.dueDate || null, employeeName: employee?.employeeName } });

// Moves a request on: a message, a new holder, or the end. `from` is where it must be now.
async function moveOn(filter, from, { user, side, message, status }) {
  const closed = !OPEN.includes(status);
  const request = await DeskRequest.findOneAndUpdate(
    { ...filter, status: { $in: from } },
    { $set: { status, ...(closed && { closedBy: user._id, closedAt: new Date() }) }, ...(message && (message.text || message.link || message.files?.length) && { $push: { messages: { ...message, by: user._id, side, at: new Date() } } }) },
    { new: true, runValidators: true }
  );
  if (!request) throw (await DeskRequest.exists(filter)) ? fail(409, 'This request has just changed. Refresh and look again.') : fail(404, 'Request not found.');
  return request;
}

module.exports = { DESK_NAME, DESK_PAGE, OPEN, deskEvent, moveOn, readMessage, tellDesk, tellEmployees };
