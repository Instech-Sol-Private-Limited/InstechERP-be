// Hostinger's own API, used to make mailboxes and to change their passwords: developers.hostinger.com
const { fail } = require('../hr/access');

const URL_BASE = process.env.HOSTINGER_API_URL || 'https://developers.hostinger.com';
const ID = /^[\w-]{1,80}$/;

async function call(key, method, path, body) {
  let res;
  try {
    res = await fetch(`${URL_BASE}/api/mail/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    console.error('Hostinger:', err.message);
    throw Object.assign(fail(502, 'Hostinger cannot be reached right now. Please try again in a moment.'), { uncertain: true });
  }
  const answer = await res.json().catch(() => ({}));
  if (res.ok) return answer;
  const said = String(answer.message || answer.error || '').replace(/\s+/g, ' ').slice(0, 200);
  console.error(`Hostinger, ${method} ${path}: ${res.status} ${said}`);
  // Never 401 to the browser: that would sign the person out of the ERP.
  if (res.status === 401 || res.status === 403) throw Object.assign(fail(409, 'Hostinger does not accept the API key. The Super Admin or the Operations Manager has to add a new one.'), { badKey: true });
  if (res.status === 429) throw fail(503, 'Hostinger is busy. Please try again in a minute.');
  if (res.status >= 500) throw Object.assign(fail(502, 'Hostinger had a problem. Please try again in a moment.'), { uncertain: true });
  throw Object.assign(fail(res.status === 409 ? 409 : 400, `Hostinger said: ${said || 'this is not possible'}`), { hostinger: res.status });
}

// The email plans that are ready to use, each with its domain.
async function plans(key) {
  const { data = [] } = await call(key, 'GET', '/orders?status=active&per_page=100');
  return data.filter((o) => ID.test(o.id) && o.domain?.name).map((o) => ({ id: o.id, domain: o.domain.name.toLowerCase(), seats: o.seats ?? null }));
}
const mailboxCount = async (key, orderId) => (await call(key, 'GET', `/orders/${orderId}/mailboxes?per_page=1`)).meta?.total ?? null;
async function mailboxExists(key, orderId, address) {
  const { data = [] } = await call(key, 'GET', `/orders/${orderId}/mailboxes?per_page=100&search=${encodeURIComponent(address)}`);
  return data.some((m) => String(m.address).toLowerCase() === address);
}
const createMailbox = (key, orderId, localPart, password) => call(key, 'POST', `/orders/${orderId}/mailboxes`, { local_part: localPart, password });
const setPassword = (key, mailboxId, password) => call(key, 'PATCH', `/mailboxes/${mailboxId}/password`, { password });

module.exports = { createMailbox, mailboxCount, mailboxExists, plans, setPassword };
