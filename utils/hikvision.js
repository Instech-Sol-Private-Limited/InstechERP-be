// Reads the event messages a Hikvision terminal sends over "HTTP listening".
const { companyTimeToDate } = require('./calendar');

const ACCESS_EVENT = 5;
// Successful card, fingerprint, face, PIN and combined checks (MINOR_*_PASS in Hikvision's
// access control event list). Refused and timed-out attempts are not punches.
const PASSED = new Set([0x01, 0x02, 0x26, 0x28, 0x2b, 0x2e, 0x36, 0x39, 0x3c, 0x3f, 0x42, 0x45, 0x48, 0x4b, 0x4d, 0x65, 0x69]);

// The JSON part of a multipart message. The other parts are photos, which are not kept.
function jsonPart(body, boundary) {
  const mark = Buffer.from(`--${boundary}`);
  let start = body.indexOf(mark);
  while (start !== -1) {
    const next = body.indexOf(mark, start + mark.length);
    const part = body.subarray(start + mark.length, next === -1 ? body.length : next);
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      const content = part.subarray(headerEnd + 4);
      if (content.subarray(0, 20).toString('utf8').trimStart().startsWith('{')) return content.toString('utf8');
    }
    start = next;
  }
  return '';
}

// Returns the message as an object, or null when it is not JSON.
function parseMessage(contentType = '', body) {
  const boundary = /^multipart\/.*boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  try {
    const message = JSON.parse(boundary ? jsonPart(body, boundary) : body.toString('utf8'));
    return message && typeof message === 'object' ? message : null;
  } catch {
    return null;
  }
}

// Returns { personId, personName, time } for a successful scan, otherwise null.
function readScan(event, major, minor, when) {
  if (Number(major) !== ACCESS_EVENT || !PASSED.has(Number(minor))) return null;
  const personId = String(event.employeeNoString || event.employeeNo || '').trim();
  const sent = String(when || '');
  const time = /(Z|[+-]\d{2}:?\d{2})$/.test(sent) ? new Date(sent) : companyTimeToDate(sent);
  if (!personId || Number.isNaN(time.getTime())) return null;
  return { personId, personName: String(event.name || '').trim().slice(0, 90), time };
}

// A scan as the device reports it when it happens.
const punchFrom = ({ AccessControllerEvent: event, dateTime }) => (event ? readScan(event, event.majorEventType, event.subEventType, dateTime) : null);

// A scan from the records stored on the device.
const punchFromRecord = (record) => (record && typeof record === 'object' ? readScan(record, record.major, record.minor, record.time) : null);

module.exports = { parseMessage, punchFrom, punchFromRecord };
