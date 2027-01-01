// Sign-in tokens. Each carries the number of the login's session, so raising that number ends every open sign-in.
const jwt = require('jsonwebtoken');
const { isRequired } = require('./twoStep');

const ALGORITHM = 'HS256';
const SECOND_STEP = 'second-step';
const sessionToken = (user) => jwt.sign({ id: user._id, s: user.session || 0 }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d', algorithm: ALGORITHM });
const readToken = (token) => jwt.verify(token, process.env.JWT_SECRET, { algorithms: [ALGORITHM] });

// Given after the right password while the code is still missing. It opens nothing else.
const halfToken = (user) => jwt.sign({ id: user._id, s: user.session || 0, for: SECOND_STEP }, process.env.JWT_SECRET, { expiresIn: '10m', algorithm: ALGORITHM });
function readHalfToken(token) {
  try {
    const read = readToken(token);
    return read.for === SECOND_STEP ? read : null;
  } catch {
    return null;
  }
}
const isSession = (read, user) => !read.for && (read.s || 0) === (user.session || 0);

// True while somebody still has to set up two-step sign-in before they can go on.
const mustSetUp = async (user) => !user.twoStepOn && isRequired(user);

module.exports = { halfToken, isSession, mustSetUp, readHalfToken, readToken, sessionToken };
