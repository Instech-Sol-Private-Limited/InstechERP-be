// What the lists in this folder share.
const { hasFullAccess } = require('../../roles');
const { fail, same } = require('../../hr/access');
const { canSeeSalaries } = require('../../salaryAccess');
const { seesPrices } = require('../../projects/access');
const { todayKey } = require('../../calendar');

const is = (...roles) => (user) => hasFullAccess(user) || roles.includes(user?.role);
const full = hasFullAccess;
// Some roles can be given less than usual (User.permissions).
const may = (user, permission) => hasFullAccess(user) || !!user?.permissions?.[permission];

// Who a column is for. Without one of these flags it is for everybody who may open the list.
const SEES = {
  pay: canSeeSalaries,
  home: (user) => user?.role !== 'accountant', // where somebody lives, and whom to call
  price: seesPrices,
};

// A column: where it is in the record, its heading, and what is special about it:
// pay, home, price = who sees it; read = goes out but never in; new = only when the record is added; need = has to be filled in;
// day, time, lines, weekdays, json, text = how it is written; ref = points to another record.
function col(path, label, flags = '', more = {}) {
  const flag = Object.fromEntries(flags.split(' ').filter(Boolean).map((f) => [f, true]));
  return { path, label, flag: { ...flag, ...more } };
}
// Several parts in one cell, such as the lines of an invoice: [[path, label], ...]
const parts = (path, label, fields, flags = '') => col(path, label, flags, { parts: fields.map((f) => (Array.isArray(f) ? { path: f[0], ref: f[1] } : { path: f })) });

const own = (req) => ({ owner: req.companyOwnerId });
const notLater = (day, what = 'The date') => { if (day && day > todayKey()) throw fail(400, `${what} cannot be in the future`); };
const keyOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null);

module.exports = { SEES, canSeeSalaries, col, fail, full, is, keyOf, may, notLater, own, parts, same, todayKey };
