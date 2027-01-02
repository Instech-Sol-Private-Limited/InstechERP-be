const AccountsSetting = require('../../models/AccountsSetting');
const COMPANY = require('../company');

// The saved settings, or the standard ones as long as nobody has changed anything.
async function settingsFor(owner) {
  const settings = ((await AccountsSetting.findOne({ owner })) || new AccountsSetting({ owner })).toObject({ flattenMaps: true });
  const { company } = settings;
  return { ...settings, company: company && Object.values(company).some(Boolean) ? company : { ...company, ...COMPANY } };
}

// The office moved from Pakland City Center in I-8 to G-8/4. Where the old address was saved, the new one takes its place.
const moveOffice = () => AccountsSetting.updateMany({ 'company.address': /pakland/i }, { $set: { 'company.address': COMPANY.address } });

module.exports = { moveOffice, settingsFor };
