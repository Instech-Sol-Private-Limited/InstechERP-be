// The one place where something is sent to the AI service: Claude, by Anthropic.
const User = require('../../models/User');
const AiSetting = require('../../models/AiSetting');
const AiUse = require('../../models/AiUse');
const { fail } = require('../hr/access');
const { localClock, companyTimeToDate } = require('../calendar');
const { tellUsers } = require('../notify');
const { FULL_ACCESS_ROLES } = require('../roles');
const { readKey } = require('./key');

// The quick one writes texts and answers questions, the deep one reads the company. The Super Admin can choose others.
// In dollars for a million tokens, in and out.
const QUICK = process.env.AI_MODEL || 'claude-haiku-5-5';
const DEEP = process.env.AI_DEEP_MODEL || 'claude-sonnet-5-6';
const PRICES = { 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-6': [2, 10], 'claude-opus-5-6': [4, 20] };
const ROUNDS = 5; // times it can look something up for one question
const WARN_AT = 0.8; // of the limit

const FEATURES = ['ask', 'text', 'fill', 'document', 'email', 'request', 'analysis'];
const modelsOf = (settings) => ({ quick: settings.quick || QUICK, deep: settings.deep || DEEP });

const DEPARTMENTS = { hr: 'People and HR', accounts: 'Accounts', bd: 'BD', delivery: 'Projects', development: 'Development', founder: 'Company', documents: 'Documents', email: 'Email', management: 'Reports and requests', portal: 'Own portal', tasks: 'To-do list' };
const IN_DASHBOARD = { projects: 'Projects', pm: 'Projects', expenses: 'Accounts', approvals: 'Approvals', team: 'People and HR', hiring: 'People and HR', steps: 'People and HR', reports: 'Company' };
// The department a page of the ERP belongs to.
function departmentOf(page) {
  const [first, second] = String(page || '').split(/[?#]/)[0].split('/').filter(Boolean);
  return (first === 'dashboard' ? IN_DASHBOARD[second] : Object.hasOwn(DEPARTMENTS, first || '') && DEPARTMENTS[first]) || 'Elsewhere';
}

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

// Settings that were saved before a new one was added get its standard value.
const settingsOf = async (owner) => ({ ...new AiSetting({ owner }).toObject(), ...(await AiSetting.findOne({ owner }).lean()) });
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
  if (user && (settings.blocked || []).some((id) => String(id) === String(user))) throw fail(403, 'The AI is switched off for you. Ask the Super Admin.');
  if (!settings[feature]) throw fail(403, 'The AI is switched off for this.');
  const spent = await spentThisMonth(owner);
  if (spent >= settings.limitUSD) throw fail(429, `The AI has reached its limit of $${settings.limitUSD} for this month.`);
  if (user && (await AiUse.countDocuments({ user, createdAt: { $gte: new Date(Date.now() - 3600 * 1000) } })) >= (settings.perHour || 40)) throw fail(429, 'You have asked the AI very often in the last hour. Try again a little later.');
  return spent;
}

// Tells the management once when most of the month's money is used, and once when all of it is.
async function warn(owner, before, after, limit) {
  const passed = [1, WARN_AT].find((part) => before < limit * part && after >= limit * part);
  if (!passed) return;
  const people = await User.find({ $or: [{ _id: owner }, { companyOwner: owner }], role: { $in: FULL_ACCESS_ROLES }, status: 'active' }).distinct('_id');
  await tellUsers(owner, people, { title: passed === 1 ? `The AI has reached its limit of $${limit} for this month` : `The AI has used ${WARN_AT * 100}% of its limit for this month`, message: passed === 1 ? 'It answers again next month, or when you raise the limit.' : 'It stops when the limit is reached. You can raise it.', link: '/dashboard/ai' });
}

// Returns { text, data, use }: `data` when a `schema` was given, `use` is the id for feedback. `earlier` are the messages before
// this one. With `tools`, `run(input, name)` returns { text, failed } for each thing the AI wants to look up.
async function ask({ owner, user = null, feature, action, system, text, earlier = [], schema = null, tools = null, run = null, deep = false, settings = null, page = '' }) {
  const key = readKey();
  if (!key) throw fail(503, 'The AI is not set up yet.');
  const rules = settings || (await settingsOf(owner));
  const spent = await checkAllowed({ owner, user, feature, settings: rules });
  const model = modelsOf(rules)[deep ? 'deep' : 'quick'];
  const messages = [...earlier, { role: 'user', content: text }];
  const total = { tokensIn: 0, tokensOut: 0, costUSD: 0 };
  let answer;
  let use;
  try {
    for (let round = 0; ; round += 1) {
      answer = await clientFor(key).messages.create({
        model,
        max_tokens: 16000,
        system,
        messages,
        ...(tools && { tools, tool_choice: { type: round < ROUNDS ? 'auto' : 'none' } }),
        output_config: { effort: deep ? 'medium' : 'low', ...(schema && { format: { type: 'json_schema', schema } }) },
      });
      const { usage } = answer;
      const tokensIn = usage.input_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
      total.tokensIn += tokensIn;
      total.tokensOut += usage.output_tokens;
      total.costUSD += costOf(model, tokensIn, usage.output_tokens);
      if (answer.stop_reason !== 'tool_use' || !run) break;
      const wanted = answer.content.filter((b) => b.type === 'tool_use');
      const results = await Promise.all(wanted.map(async (b) => {
        const { text: content, failed } = await run(b.input, b.name).catch((err) => { console.error('AI look-up:', err.message); return { text: 'That could not be read.', failed: true }; });
        return { type: 'tool_result', tool_use_id: b.id, content, ...(failed && { is_error: true }) };
      }));
      // Its own thinking goes back unchanged, or the service refuses the next message.
      messages.push({ role: 'assistant', content: answer.content }, { role: 'user', content: results });
    }
  } catch (err) { throw explain(err); } finally {
    // Also an answer that cannot be used has been paid for.
    if (total.tokensIn) {
      use = await AiUse.create({ owner, user, feature, action, model, page: String(page).slice(0, 300), ...total });
      await warn(owner, spent, spent + total.costUSD, rules.limitUSD).catch((err) => console.error('AI limit:', err.message));
    }
  }
  if (answer.stop_reason === 'refusal') throw fail(422, 'The AI does not want to help with this.');
  if (answer.stop_reason === 'max_tokens') throw fail(422, 'The answer became too long. Ask for a shorter part.');
  const written = answer.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!written || answer.stop_reason !== 'end_turn') throw fail(502, 'The AI gave no usable answer. Try again.');
  let data = null;
  if (schema) {
    try { data = JSON.parse(written); } catch { throw fail(502, 'The AI gave no usable answer. Try again.'); }
  }
  return { text: written, data, use: use._id };
}

module.exports = { FEATURES, PRICES, ask, departmentOf, modelsOf, monthStart, settingsOf, spentThisMonth };
