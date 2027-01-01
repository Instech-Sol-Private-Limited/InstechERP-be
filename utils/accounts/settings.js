const AccountsSetting = require('../../models/AccountsSetting');
const COMPANY = require('../company');

// The saved settings, or the standard ones as long as nobody has changed anything.
async function settingsFor(owner) {
  const settings = ((await AccountsSetting.findOne({ owner })) || new AccountsSetting({ owner })).toObject({ flattenMaps: true });
  const { company } = settings;
  return { ...settings, company: company && Object.values(company).some(Boolean) ? company : { ...company, ...COMPANY } };
}

module.exports = { settingsFor };
