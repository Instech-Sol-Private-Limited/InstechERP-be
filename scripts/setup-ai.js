// Puts the key of the Claude account on this server: npm run setup-ai
// Run it as the same Linux user that runs the ERP. The key is not shown while it is typed, and only that user can read the file.
const readline = require('readline');
require('dotenv').config();
const { keyFile, saveKey } = require('../utils/ai/key');

function askHidden(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer.trim()); });
    rl._writeToOutput = () => {}; // eslint-disable-line no-underscore-dangle
  });
}

async function main() {
  let Anthropic;
  try {
    Anthropic = require('@anthropic-ai/sdk'); // eslint-disable-line global-require
  } catch {
    throw new Error('Run npm install first.');
  }
  if (process.env.ANTHROPIC_API_KEY) console.log('ANTHROPIC_API_KEY is set on this server and is used before the key you save here.');
  const key = await askHidden('Paste the API key from the Claude Console and press Enter (it stays invisible): ');
  if (!/^sk-ant-\S{20,}$/.test(key)) throw new Error('This does not look like a Claude API key. It starts with sk-ant-');
  // Only looks up a model, so this test costs nothing.
  await new Anthropic({ apiKey: key }).models.retrieve(process.env.AI_MODEL || 'claude-haiku-5-5');
  console.log(`The key works. It is in ${saveKey(key)}`);
  console.log('The ERP uses it from now on; it does not need a restart. Check the switches and the limit in the ERP under My account, AI help.');
}

main().catch((err) => {
  console.error(err.status === 401 ? 'Claude does not accept this key. Copy it again from the Console.' : `Not saved: ${err.message}`);
  console.error(`Nothing was changed in ${keyFile()}`);
  process.exit(1);
});
