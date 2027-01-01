// Logins that follow the employee record. The role comes from the designation.
// HR opens portal logins at once. A role that can see salaries, prices or other teams needs the
// Operations Manager or the Super Admin, so nobody can give such access through a designation alone.
const crypto = require('crypto');
const validator = require('validator');
const Designation = require('../../models/Designation');
const Employee = require('../../models/Employee');
const User = require('../../models/User');
const { MANAGER_ROLES, hasFullAccess, isPortalRole } = require('../roles');
const { emitEvent } = require('../events');
const { fail, same } = require('./access');
const { openFor } = require('./companyEmail');
const { isCompanyEmail } = require('../security/companyEmail');

const PASSWORD_DAYS = 14;
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // none that look alike

const newPassword = () => Array.from({ length: 12 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
// Written the way the sign-in form reads it, or the person could not sign in.
const cleanEmail = (email) => (validator.isEmail(String(email || '').trim()) ? validator.normalizeEmail(String(email).trim()) : null);
const mayGive = (actor, role) => isPortalRole(role) || hasFullAccess(actor);

// A password that works until the person signs in and chooses their own. Counted from the joining date for someone who starts later.
function giveOneTimePassword(user, employee) {
  const password = newPassword();
  const from = Math.max(Date.now(), new Date(employee?.dateOfJoining || 0).getTime());
  user.set({ password, mustChangePassword: true, passwordExpiresAt: new Date(from + PASSWORD_DAYS * 86400000) });
  return password;
}
const setRole = (user, role) => user.set({ role, permissions: {} }); // an empty set falls back to what the role has
const credentials = (user, password) => ({ employee: user.employee, email: user.email, role: user.role, ...(password && { password, expiresAt: user.passwordExpiresAt }) });

// `signInEmail` is one that HR typed. Otherwise it is the company email, or else the email on the record.
async function createLogin({ employee, actor, signInEmail }) {
  if (employee.status !== 'active') return null;
  const known = await User.findOne({ employee: employee._id }).select('email role').lean();
  if (known) return { state: 'exists', email: known.email, role: known.role };
  const wanted = signInEmail || employee.companyEmail || employee.email;
  if (!wanted) return { state: 'no_email' };
  const email = cleanEmail(wanted);
  if (!email) return { state: 'bad_email', email: wanted };
  if (!(await isCompanyEmail(email))) return { state: 'not_company', email };
  if (await User.exists({ email })) return { state: 'email_taken', email };
  const designation = employee.designationRef && (await Designation.findById(employee.designationRef).select('role').lean());
  const role = designation?.role || 'employee';
  const now = mayGive(actor, role);
  const user = new User({ name: employee.employeeName.slice(0, 60), email, role: now ? role : 'employee', status: now ? 'active' : 'disabled', employee: employee._id, companyOwner: employee.owner, createdBy: actor._id });
  if (!now) user.accessRequest = { role, fresh: true, by: actor._id, at: new Date() };
  const password = giveOneTimePassword(user, employee);
  try {
    await user.save();
  } catch (err) {
    if (err.code === 11000) return { state: 'email_taken', email };
    throw err;
  }
  await openFor(employee, user);
  if (!now) loginEvent('waiting', user, { by: actor._id, actor });
  return now ? { state: 'ready', ...credentials(user, password) } : { state: 'waiting', email, role };
}

// HR hears how it ended; whoever decides is told that something waits.
const loginEvent = (what, user, { by, actor = null }) => emitEvent(`hr.login.${what}`, { owner: user.companyOwner, actor: actor?._id || null, employee: user.employee, record: { kind: 'login', id: user._id, label: user.name }, data: {}, people: { asker: by } });

// Creates the login for a new employee. A login that can't be made never stops the hiring: the reason comes back instead.
const openLogin = (what) => createLogin(what).catch((err) => {
  console.error(err.stack);
  return { state: 'failed' };
});

const teamOf = (user) => Employee.countDocuments({ manager: user._id });
async function checkTeam(user, role) {
  if (!MANAGER_ROLES.includes(user.role) || MANAGER_ROLES.includes(role)) return;
  const team = await teamOf(user);
  if (team) throw fail(409, `${user.name} still manages ${team} ${team === 1 ? 'person' : 'people'}. Give them another manager first.`);
}

// After a promotion, a one-time password that somebody else may have seen is replaced.
function raise(user, employee, role) {
  const renew = isPortalRole(user.role) && !isPortalRole(role) && user.mustChangePassword;
  setRole(user, role);
  return renew ? giveOneTimePassword(user, employee) : null;
}

// Someone got another designation. Call it before the employee is saved: it refuses what can't be done.
async function followDesignation({ employee, designation, actor }) {
  const user = await User.findOne({ employee: employee._id });
  if (!user || user.role === 'superadmin') return null;
  const { role } = designation;
  const own = same(user, actor);
  if (user.role === role && !user.accessRequest?.role) return null;
  if (own && hasFullAccess(actor)) return null; // nobody locks themselves out by accident
  // Taking a staff role away is the same decision as giving one.
  if (!hasFullAccess(actor) && !(isPortalRole(user.role) && isPortalRole(role))) {
    if (user.role === role) user.accessRequest = null;
    else user.accessRequest = { role, fresh: !!user.accessRequest?.fresh, by: actor._id, at: new Date() };
    await user.save();
    if (user.accessRequest?.role) loginEvent('waiting', user, { by: actor._id, actor });
    return user.accessRequest?.role ? { state: 'waiting', email: user.email, role } : null;
  }
  await checkTeam(user, role);
  const fresh = !!user.accessRequest?.fresh;
  user.accessRequest = null;
  let password = raise(user, employee, role);
  if (fresh) {
    user.status = 'active';
    password = giveOneTimePassword(user, employee);
  }
  await user.save();
  return { state: password ? 'ready' : 'changed', ...credentials(user, password) };
}

// The Operations Manager or the Super Admin answers what HR asked for.
async function answerRequest(user, { approve, role }) {
  const request = user.accessRequest;
  if (!request?.role) throw fail(409, 'This has already been answered.');
  const employee = await Employee.findById(user.employee).select('dateOfJoining status').lean();
  if (!approve) {
    user.accessRequest = null; // a new login stays off, and HR can still open it as a plain employee
    await user.save();
    loginEvent('declined', user, { by: request.by });
    return { state: 'declined', email: user.email, role: user.role };
  }
  if (role !== request.role) throw fail(409, 'The request has changed. Refresh and look again.');
  if (employee?.status !== 'active') throw fail(409, 'This person is not an active employee any more.');
  await checkTeam(user, role);
  const { fresh, by } = request;
  user.accessRequest = null;
  let password = raise(user, employee, role);
  if (fresh) {
    user.status = 'active';
    password = giveOneTimePassword(user, employee);
  }
  await user.save();
  loginEvent('approved', user, { by });
  return { state: password ? 'ready' : 'changed', ...credentials(user, password) };
}

module.exports = { answerRequest, cleanEmail, credentials, followDesignation, giveOneTimePassword, openLogin, setRole, teamOf };
