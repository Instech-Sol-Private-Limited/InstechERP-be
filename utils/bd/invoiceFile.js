// Reads an uploaded invoice. What it is follows from its first bytes, not from its name.
const BdInvoice = require('../../models/BdInvoice');
const { fail } = require('./access');

const MOST = 4 * 1024 * 1024;
const typeOf = (b) => {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return ['application/pdf', 'pdf'];
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', 'png'];
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return ['image/webp', 'webp'];
  return null;
};

function readInvoice(owner, file) {
  if (!file) return null;
  const data = Buffer.from(String(file.data || ''), 'base64');
  if (!data.length) throw fail(400, 'This file is empty.');
  if (data.length > MOST) throw fail(400, 'The invoice can be at most 4 MB.');
  const type = typeOf(data);
  if (!type) throw fail(400, 'The invoice must be a PDF or a picture (PNG, JPG or WebP).');
  const name = String(file.name || 'invoice').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 100) || 'invoice';
  return new BdInvoice({ owner, name: `${name}.${type[1]}`, type: type[0], data });
}

module.exports = { readInvoice };
