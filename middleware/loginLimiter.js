// Slows down password guessing: after MAX_FAILURES wrong passwords for the same
// address and email, further attempts are refused until the window has passed.
// Counts live in memory, so they are per process and reset on restart.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const MAX_KEYS = 10000;
const failures = new Map();

const keyFor = (req) => `${req.ip}|${String(req.body?.email || '').trim().toLowerCase()}`;

function loginLimiter(req, res, next) {
  const entry = failures.get(keyFor(req));
  if (entry && entry.resetAt > Date.now() && entry.count >= MAX_FAILURES) {
    res.set('Retry-After', String(Math.ceil((entry.resetAt - Date.now()) / 1000)));
    return res.status(429).json({ success: false, message: 'Too many failed sign-in attempts. Please try again in a few minutes.' });
  }
  next();
}

function recordFailure(req) {
  const now = Date.now();
  if (failures.size >= MAX_KEYS) {
    for (const [key, entry] of failures) if (entry.resetAt <= now) failures.delete(key);
    if (failures.size >= MAX_KEYS) failures.delete(failures.keys().next().value);
  }
  const key = keyFor(req);
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= now) failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
  else entry.count += 1;
}

const clearFailures = (req) => failures.delete(keyFor(req));

module.exports = { loginLimiter, recordFailure, clearFailures };
