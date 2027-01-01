// People sign in with their company email and nothing else. The domains are COMPANY_EMAIL_DOMAINS, and the one that
// is connected at Hostinger. The Super Admin is the exception, so that the company can never lock itself out.
const WelcomeSetting = require('../../models/WelcomeSetting');
const company = require('../company');

const fixed = () => (process.env.COMPANY_EMAIL_DOMAINS || company.email.split('@')[1]).split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
const domainOf = (email) => String(email || '').split('@').pop().trim().toLowerCase();

const domains = async () => [...new Set([...fixed(), ...(await WelcomeSetting.distinct('domain')).filter(Boolean)])];
const isCompanyEmail = async (email) => fixed().includes(domainOf(email)) || (await domains()).includes(domainOf(email));
const companyEmailMessage = () => `Use a company email, such as name@${fixed()[0]}.`;

module.exports = { companyEmailMessage, isCompanyEmail };
