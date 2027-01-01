// Who can book the founder, and who reads which meeting.
const { fail, route, same } = require('../hr/access');
const { STAFF_ROLES } = require('../roles');
const { runsBd, worksInBd } = require('../bd/access');

const isFounder = (user) => user.role === 'superadmin';
// BDs book for their clients. Managers talk things over. The BD Manager does both.
const kindsFor = (user) => (isFounder(user) ? [] : [...(worksInBd(user) ? ['client'] : []), ...(STAFF_ROLES.includes(user.role) ? ['team'] : [])]);
const takesPart = (user) => isFounder(user) || kindsFor(user).length > 0;

// Talks with a manager stay between the two. Client meetings can also be read and moved by whoever runs BD.
const visible = (user, owner) => {
  if (isFounder(user)) return { owner };
  return { owner, $or: [{ by: user._id }, ...(runsBd(user) ? [{ kind: 'client' }] : [])] };
};

module.exports = { fail, isFounder, kindsFor, route, same, takesPart, visible };
