// What every answer of the backend carries, and who may reach it.
const os = require('os');
const { fromHere, isSecure } = require('../requestOrigin');

// Answers are data for the ERP's own pages: never kept by a browser or a proxy, never shown inside another site.
function headers(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  });
  if (isSecure(req) && req.headers['x-forwarded-proto']) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
}

const hostOf = (value) => { try { return new URL(value).hostname; } catch { return null; } };
// Pages on the same address may read the answers, whatever their port. Others only when they are listed in ALLOWED_ORIGINS.
function corsOptions(req, callback) {
  const { origin } = req.headers;
  const listed = (process.env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
  const own = !!origin && hostOf(origin) === hostOf(`http://${req.headers.host}`);
  callback(null, { origin: own || listed.includes(origin) });
}

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|f[cd]|fe80:)/i;
const ownAddresses = () => Object.values(os.networkInterfaces()).flat().map((a) => a.address);
// From the internet the ERP is only reached through https, or passwords could be read on the way. The attendance
// device cannot use https; it has its own key and its own address. ALLOW_HTTP=yes switches this off.
function secureOnly(req, res, next) {
  const from = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (process.env.ALLOW_HTTP === 'yes' || req.socket.encrypted || fromHere(req) || PRIVATE.test(from) || ownAddresses().includes(from)) return next();
  if (/^\/api\/(device-events\/|health$)/.test(req.path)) return next();
  return res.status(403).json({ success: false, message: 'Open the ERP on its secure https address.' });
}

module.exports = { corsOptions, headers, secureOnly };
