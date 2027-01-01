// Reads a JSON body, and refuses database operators in it. Without this, {"project": {"$ne": null}} could stand
// where an id is expected and match everything.
const express = require('express');

const refuseOperators = (key, value) => {
  if (key.startsWith('$')) throw Object.assign(new SyntaxError('This request was not understood.'), { status: 400 });
  return value;
};

module.exports = (options) => express.json({ ...options, reviver: refuseOperators });
