// Treat user input as plain text when it is used in a regular expression.
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const containsText = (value) => new RegExp(escapeRegExp(value), 'i');

module.exports = { escapeRegExp, containsText };
