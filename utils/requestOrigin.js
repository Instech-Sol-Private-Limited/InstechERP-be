// Who is really calling when a web server on this machine (nginx) passes requests on. Its headers
// are only believed when the connection comes from this machine; anybody can send them otherwise.
const LOCAL = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
const fromProxy = (req) => LOCAL.includes(req.socket.remoteAddress) && !!req.headers['x-forwarded-proto'];
const last = (value) => String(value || '').split(',').pop().trim();

const fromHere = (req) => LOCAL.includes(req.socket.remoteAddress);
const clientIp = (req) => (fromProxy(req) && last(req.headers['x-forwarded-for'])) || req.socket.remoteAddress;

// True on https, and for somebody who works on this machine itself.
function isSecure(req) {
  if (req.socket.encrypted) return true;
  if (!LOCAL.includes(req.socket.remoteAddress)) return false;
  if (fromProxy(req)) return last(req.headers['x-forwarded-proto']) === 'https';
  // A proxy that does not say how the visitor came in is not trusted to be on https.
  const viaProxy = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'via'].some((h) => req.headers[h]);
  return !viaProxy && ['localhost', '127.0.0.1', '[::1]'].includes(String(req.headers.host || '').replace(/:\d+$/, '')) && process.env.NODE_ENV !== 'production';
}

module.exports = { clientIp, fromHere, isSecure };
