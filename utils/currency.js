const CurrencySetting = require('../models/CurrencySetting');

const SUPPORTED_CURRENCIES = ['USD', 'PKR'];
const DEFAULT_USD_TO_PKR = 280;

async function getCurrencySetting(ownerId) {
  let setting = await CurrencySetting.findOne({ owner: ownerId }).lean();
  if (!setting) {
    try {
      setting = (await CurrencySetting.create({ owner: ownerId, usdToPkrRate: DEFAULT_USD_TO_PKR })).toObject();
    } catch (err) {
      // Pages load several lists at once, so another request may have just created it.
      if (err.code !== 11000) throw err;
      setting = await CurrencySetting.findOne({ owner: ownerId }).lean();
    }
  }
  return setting;
}

function normalizeCurrency(currency, fallback = 'USD') {
  return SUPPORTED_CURRENCIES.includes(currency) ? currency : fallback;
}

function toPKR(amount, currency, usdToPkrRate = DEFAULT_USD_TO_PKR) {
  const value = Number(amount || 0);
  const cur = normalizeCurrency(currency, 'USD');
  return cur === 'PKR' ? value : value * Number(usdToPkrRate || DEFAULT_USD_TO_PKR);
}

function toUSD(amount, currency, usdToPkrRate = DEFAULT_USD_TO_PKR) {
  const value = Number(amount || 0);
  const cur = normalizeCurrency(currency, 'USD');
  return cur === 'USD' ? value : value / Number(usdToPkrRate || DEFAULT_USD_TO_PKR);
}

function convert(amount, fromCurrency, toCurrency, usdToPkrRate = DEFAULT_USD_TO_PKR) {
  const from = normalizeCurrency(fromCurrency, 'USD');
  const to = normalizeCurrency(toCurrency, 'USD');
  if (from === to) return Number(amount || 0);
  if (to === 'PKR') return toPKR(amount, from, usdToPkrRate);
  return toUSD(amount, from, usdToPkrRate);
}

function addCurrencyView(doc, currencyField, amountFields, setting) {
  const rate = setting?.usdToPkrRate || DEFAULT_USD_TO_PKR;
  const source = normalizeCurrency(doc[currencyField], 'USD');
  const result = { ...doc, currency: source, exchangeRateSnapshot: doc.exchangeRateSnapshot || rate };
  amountFields.forEach((field) => {
    result[`${field}USD`] = toUSD(doc[field], source, rate);
    result[`${field}PKR`] = toPKR(doc[field], source, rate);
  });
  return result;
}

module.exports = { SUPPORTED_CURRENCIES, DEFAULT_USD_TO_PKR, getCurrencySetting, normalizeCurrency, toPKR, toUSD, convert, addCurrencyView };
