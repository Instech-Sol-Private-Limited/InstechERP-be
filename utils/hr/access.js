// Who does what in the HR department.
const { hasFullAccess } = require('../roles');

// HR runs the department. The Super Admin and the Operations Manager can do the same and give the final approval.
const runsHr = (user) => hasFullAccess(user) || user?.role === 'hr';

const fail = (status, message) => Object.assign(new Error(message), { status });
const pick = (body, fields) => Object.fromEntries(fields.filter((k) => body?.[k] !== undefined).map((k) => [k, body[k]]));
const same = (a, b) => !!a && !!b && String(a._id || a) === String(b._id || b);

// Lets a route be written as a plain async function that returns the data to send.
const route = (work, status = 200) => async (req, res, next) => {
  try {
    res.status(status).json({ success: true, data: (await work(req)) ?? null });
  } catch (err) { next(err); }
};

const hrOnly = (req, res, next) => (runsHr(req.user) ? next() : next(fail(403, 'Only HR can do this.')));
const finalSay = (req, res, next) => (hasFullAccess(req.user) ? next() : next(fail(403, 'This needs the Operations Manager or the Super Admin.')));

module.exports = { runsHr, fail, pick, same, route, hrOnly, finalSay };
