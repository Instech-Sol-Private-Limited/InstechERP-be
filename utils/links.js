const { fail } = require('./hr/access');

// Links that other people will click: only ordinary web addresses.
function readLink(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch { /* said below */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) || text.length > 500) throw fail(400, 'The link must start with https://');
  return text;
}

module.exports = { readLink };
