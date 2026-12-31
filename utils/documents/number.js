const OfficeDocument = require('../../models/OfficeDocument');
const { todayKey } = require('../calendar');
const { fail } = require('../hr/access');
const { AREAS } = require('./areas');

// The next number of the department this year. Two people writing at once cannot get the same one.
async function saveNumbered(document) {
  const prefix = `${AREAS[document.area].code}-${todayKey().slice(0, 4)}-`;
  for (let tries = 0; tries < 6; tries += 1) {
    const last = await OfficeDocument.find({ owner: document.owner, number: { $regex: `^${prefix}` } }).sort({ number: -1 }).collation({ locale: 'en', numericOrdering: true }).limit(1).select('number').lean();
    document.number = `${prefix}${String(Number(last[0]?.number.slice(prefix.length) || 0) + 1).padStart(4, '0')}`;
    await document.fillIn?.(document.number);
    try {
      return await document.save();
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw fail(409, 'Somebody else is making documents at this moment. Please try again.');
}

module.exports = { saveNumbered };
