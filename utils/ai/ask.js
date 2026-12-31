// The one place where something is sent to the AI service: Claude, by Anthropic.
const AiSetting = require('../../models/AiSetting');
const AiUse = require('../../models/AiUse');
const { fail } = require('../hr/access');
const { localClock, companyTimeToDate } = require('../calendar');
const { readKey } = require('./key');

// The quick one writes texts, the deep one reads the company. In dollars for a million tokens, in and out.
const QUICK = process.env.AI_MODEL || 'claude-haiku-5-5';
const DEEP = process.env.AI_DEEP_MODEL || 'claude-sonnet-5-6';
const PRICES = { 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-6': [2, 10], 'claude-opus-5-6': [4, 20] };
const AN_HOUR = 40; // times one person can ask

const FEATURES = ['document', 'email', 'request', 'analysis'];

let client;
let clientKey;
function clientFor(key) {
  if (client && clientKey === key) return client;
  // Loaded here, so the rest of the ERP still starts when `npm install` was forgotten.
  const Anthropic = require('@anthropic-ai/sdk'); // eslint-disable-line global-require
  client = new Anthropic({ apiKey: key, timeout: 5 * 60 * 1000, maxRetries: 2 });
  clientKey = key;
  return client;
}

const settingsOf = async (owner) => (await AiSetting.findOne({ owner }).lean()) || new AiSetting({ owner }).toObject();
const monthStart = () => companyTimeToDate(`${localClock().toISOString().slice(0, 7)}-01T00:00:00`);
const sumCost = async (match) => (await AiUse.aggregate([{ $match: match }, { $group: { _id: null, cost: { $sum: '$costUSD' } } }]))[0]?.cost || 0;
const spentThisMonth = (owner) => sumCost({ owner, createdAt: { $gte: monthStart() } });

// An unknown model counts as the dearest one, so the limit is never passed by mistake.
const costOf = (model, tokensIn, tokensOut) => {
  const [a, b] = PRICES[model] || PRICES['claude-opus-5-6'];
  // The quick model costs five times as much for a very long text.
  const times = model === 'claude-haiku-5-5' && tokensIn > 100000 ? 5 : 1;
  return ((tokensIn * a + tokensOut * b) * times) / 1e6;
};

// What went wrong, in words for the person who asked. The details go to the log of the server.
function explain(err) {
  if (err.status && err.message && !err.headers) return err; // our own
  console.error('AI:', err.status || '', err.message);
  const status = err.status;
  if (err.code === 'MODULE_NOT_FOUND') return fail(503, 'The AI part is not installed on the server yet. Run npm install in the backend.');
  if (status === 401 || status === 403) return fail(503, 'The AI key does not work any more. Ask the Super Admin to set it up again.');
  if (status === 400 && /credit|billing/i.test(err.message)) return fail(503, 'The credit of the AI account is used up. The Super Admin can add more in the Claude Console.');
  if (status === 429 || status === 529 || status >= 500) return fail(503, 'The AI is busy at the moment. Try again in a minute.');
  if (!status) return fail(503, 'The AI service cannot be reached. Try again in a minute.');
  return fail(502, 'The AI could not answer this. Try again with other words.');
}

async function checkAllowed({ owner, user, feature, settings }) {
  if (!settings[feature]) throw fail(403, 'The AI is switched off for this.');
  if ((await spentThisMonth(owner)) >= settings.limitUSD) throw fail(429, `The AI has reached its limit of $${settings.limitUSD} for this month.`);
  if (user && (await AiUse.countDocuments({ user, createdAt: { $gte: new Date(Date.now() - 3600 * 1000) } })) >= AN_HOUR) throw fail(429, 'You have asked the AI very often in the last hour. Try again a little later.');
}

// Returns { text, data, use }: `data` when a `schema` was given, `use` is the id for feedback.
async function ask({ owner, user = null, feature, action, system, text, schema = null, deep = false, settings = null }) {
  const key = readKey();
  if (!key) throw fail(503, 'The AI is not set up yet.');
  await checkAllowed({ owner, user, feature, settings: settings || (await settingsOf(owner)) });
  const model = deep ? DEEP : QUICK;
  let answer;
  try {
    answer = await clientFor(key).messages.create({
      model,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: text }],
      output_config: { effort: deep ? 'medium' : 'low', ...(schema && { format: { type: 'json_schema', schema } }) },
    });
  } catch (err) { throw explain(err); }
  const { usage } = answer;
  const tokensIn = usage.input_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  // Also an answer that cannot be used has been paid for.
  const use = await AiUse.create({ owner, user, feature, action, model, tokensIn, tokensOut: usage.output_tokens, costUSD: costOf(model, tokensIn, usage.output_tokens) });
  if (answer.stop_reason === 'refusal') throw fail(422, 'The AI does not want to help with this text.');
  if (answer.stop_reason === 'max_tokens') throw fail(422, 'The answer became too long. Ask for a shorter part.');
  const written = answer.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!written || answer.stop_reason !== 'end_turn') throw fail(502, 'The AI gave no usable answer. Try again.');
  let data = null;
  if (schema) {
    try { data = JSON.parse(written); } catch { throw fail(502, 'The AI gave no usable answer. Try again.'); }
  }
  return { text: written, data, use: use._id };
}

module.exports = { FEATURES, ask, monthStart, settingsOf, spentThisMonth };
