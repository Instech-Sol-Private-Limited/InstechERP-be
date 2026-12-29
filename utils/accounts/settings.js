const AccountsSetting = require('../../models/AccountsSetting');

// The saved settings, or the standard ones as long as nobody has changed anything.
const settingsFor = async (owner) => ((await AccountsSetting.findOne({ owner })) || new AccountsSetting({ owner })).toObject({ flattenMaps: true });

module.exports = { settingsFor };
