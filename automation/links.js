// Which page something opens depends on who is looking. A trigger can give `link` for staff, `portalLink`
// for employees and `roleLinks` for roles with their own version of a page.
const { isPortalRole } = require('../utils/roles');

const linksOf = (trigger, record) => ({ staff: record?.link || trigger?.link || '', portal: trigger?.portalLink || '', roles: trigger?.roleLinks || {} });
const linkFor = (user, links) => {
  if (!links) return '';
  if (isPortalRole(user.role)) return links.portal || '';
  return links.roles?.[user.role] ?? links.staff ?? '';
};

module.exports = { linksOf, linkFor };
