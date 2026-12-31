// Takes out what the AI does not need to know before a text leaves the server, and puts it back in the answer.
const { hidesPassword } = require('../projects/access');

const DATE = /(\b\d{4}-\d{2}-\d{2}\b)/;
const SECRET = /\b(pass(?:word|code)?|pwd|pin|secret|api[ _-]?key|token)(\s*[:=]\s*)(\S+)/gi;
const EMAIL = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[a-z]{2,}/gi;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g;
// Phone numbers, ID card numbers, bank accounts and cards: ten digits or more with at most small gaps. Amounts have commas or are shorter.
const NUMBER = /\+?\(?\d(?:[ ()-]{0,2}\d){9,22}/g;

function createMask() {
  const codes = new Map(); // what it was -> its code
  const count = {};
  const code = (kind, value) => {
    if (!codes.has(value)) {
      count[kind] = (count[kind] || 0) + 1;
      codes.set(value, `[${kind}-${count[kind]}]`);
    }
    return codes.get(value);
  };
  const names = []; // [what to look for, code], longest first
  return {
    // Names of clients and projects, for the analysis.
    addName(kind, name) {
      const value = String(name || '').trim();
      if (value.length < 2) return value;
      const known = codes.has(value);
      const result = code(kind, value);
      if (!known) {
        // Whole words only. A short name can be a normal word too, so it has to be written the same way.
        const exact = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        names.push([new RegExp(`(?<![\\p{L}\\d])${exact}(?![\\p{L}\\d])`, value.length < 6 ? 'gu' : 'giu'), result, value.length]);
        names.sort((a, b) => b[2] - a[2]);
      }
      return result;
    },
    hide(text) {
      let result = String(text ?? '');
      names.forEach(([name, c]) => { result = result.replace(name, c); });
      result = result.replace(SECRET, (_, word, sign, value) => `${word}${sign}${code('SECRET', value)}`);
      result = result.replace(EMAIL, (m) => code('EMAIL', m)).replace(IBAN, (m) => code('ACCOUNT', m));
      // A row of dates looks like a long number, so dates are left alone.
      return result.split(DATE).map((part, i) => (i % 2 ? part : part.replace(NUMBER, (m) => code('NUMBER', m)))).join('');
    },
    show(text) {
      let result = String(text ?? '');
      // [NUMBER-1] is not a part of [NUMBER-10], because of the bracket.
      codes.forEach((c, value) => { result = result.split(c).join(value); });
      return result;
    },
  };
}

module.exports = { createMask, hidesPassword };
