// The key of the Claude account. It is ANTHROPIC_API_KEY when that is set, and otherwise a file in the home folder of the
// server's user, written by `npm run setup-ai`. Never in the database, in the repository or in an answer to the browser.
const fs = require('fs');
const os = require('os');
const path = require('path');

const keyFile = () => process.env.AI_KEY_FILE || path.join(os.homedir(), '.instech-erp', 'ai.key');

function readKey() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
  try {
    return fs.readFileSync(keyFile(), 'utf8').trim();
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('AI key:', err.message);
    return '';
  }
}

function saveKey(key) {
  const file = keyFile();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${key}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

module.exports = { keyFile, readKey, saveKey };
