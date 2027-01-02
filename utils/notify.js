// Messages behind the bell that belong to a request itself. Everything else is up to the automations.
const Notification = require('../models/Notification');
const User = require('../models/User');
const { FULL_ACCESS_ROLES } = require('./roles');

const send = async (owner, users, { title, message = '', link = '' }) => {
  if (users.length) await Notification.insertMany(users.map((user) => ({ owner, user, title: title.slice(0, 200), message: message.slice(0, 2000), link })));
};
// The request itself is already saved, so a message that fails must not fail it.
const quietly = (work) => (...args) => work(...args).catch((err) => console.error('Notification:', err));

const tellEmployees = quietly(async (owner, employees, what) => send(owner, await User.find({ employee: { $in: [].concat(employees) }, status: 'active' }).distinct('_id'), what));

const tellUsers = quietly((owner, users, what) => send(owner, [...new Set(users.filter(Boolean).map((u) => String(u._id || u)))], what));

const DESK_ROLE = { hr: ['hr'], accounts: ['accountant'], operations: ['operations_manager', 'admin'] };
// Whoever works there, or the people with full access when nobody does.
const tellDesk = quietly(async (owner, desk, what) => {
  const staff = await User.find({ companyOwner: owner, role: { $in: DESK_ROLE[desk] }, status: 'active' }).distinct('_id');
  await send(owner, staff.length ? staff : await User.find({ $or: [{ _id: owner }, { companyOwner: owner }], role: { $in: FULL_ACCESS_ROLES }, status: 'active' }).distinct('_id'), what);
});

module.exports = { tellEmployees, tellUsers, tellDesk };
