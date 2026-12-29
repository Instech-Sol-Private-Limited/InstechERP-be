// Encrypts mailbox passwords. The key is never in the database or in the repository: it is MAIL_ENCRYPTION_KEY
// when that is set, and otherwise a file in the home folder of the server's user, made the first time it is needed.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const keyFile = () => process.env.MAIL_KEY_FILE || path.join(os.homedir(), '.instech-erp', 'mail.key');
let cached;

function keyText() {
  if (process.env.MAIL_ENCRYPTION_KEY) return process.env.MAIL_ENCRYPTION_KEY;
  const file = keyFile();
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(file, `${crypto.randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err; // another process was first
  }
  return fs.readFileSync(file, 'utf8').trim();
}

function key() {
  if (cached) return cached;
  const text = keyText();
  if (text.length < 32) throw new Error('The key for mailbox passwords is too short. It needs at least 32 characters.');
  cached = crypto.scryptSync(text, 'instech-erp-mailbox', 32);
  return cached;
}

// `address` is sealed in, so one mailbox's password cannot be moved to another.
function encrypt(password, address) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(address));
  const data = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64'))).join('.');
}

function decrypt(secret, address) {
  const [, iv, tag, data] = secret.split('.').map((p, i) => (i ? Buffer.from(p, 'base64') : p));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(address));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt };
