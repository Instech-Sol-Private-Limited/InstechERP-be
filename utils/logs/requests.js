// Gives every request its context, and writes down how it ended.
const { randomUUID } = require('crypto');
const { clientIp } = require('../requestOrigin');
const { within } = require('./context');
const { write } = require('./logger');

const SLOW = 3000;
// An answer to an anonymous survey: when it came and from whom is written down nowhere, and a failure without the person.
const SEALED = /^\/api\/surveys\/[^/]+\/answers/i;
// The key of an attendance device is in its address. No other address holds a secret, and what was searched for is left out.
const addressOf = (req) => req.originalUrl.split('?')[0].replace(/^(\/api\/device-events\/)[^/]+/, '$1(key)').slice(0, 300);

module.exports = function requests(req, res, next) {
  if (req.method === 'OPTIONS') return next(); // a browser that asks whether it may ask
  const started = process.hrtime.bigint();
  const own = { id: randomUUID(), ip: clientIp(req) };
  req.context = own;
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 400) own.problem = body?.message;
    return json(body);
  };
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    const ms = Number((process.hrtime.bigint() - started) / 1000000n);
    if (SEALED.test(req.originalUrl)) {
      if (res.statusCode < 400) return;
      Object.assign(own, { user: undefined, ip: undefined });
    }
    const status = res.writableFinished ? res.statusCode : 499; // whoever asked did not wait for the answer
    const level = status >= 500 ? 'Error' : status >= 400 && status !== 499 ? 'Warning' : 'Information';
    const Path = addressOf(req);
    // Reading pages and the signals of attendance devices would bury everything else, so those are in the file only.
    const quiet = level === 'Information' && ms < SLOW && (req.method === 'GET' || Path.startsWith('/api/device-events/'));
    within(own, () => write(level, own.problem ? '{Method} {Path} answered {Status} in {Ms} ms: {Problem}' : '{Method} {Path} answered {Status} in {Ms} ms', { Method: req.method, Path, Status: status, Ms: ms, Problem: own.problem }, { quiet }));
  };
  res.on('finish', finish);
  res.on('close', finish);
  return within(own, next);
};
