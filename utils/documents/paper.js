const Letterhead = require('../../models/Letterhead');
const { fail, managesPaper } = require('./access');

const defaultPaper = async (owner) => (await Letterhead.findOne({ owner, isDefault: true, archived: false }).select('_id').lean())?._id.toString();

// What a document can be written on: 'default' follows the company's choice, 'none' is empty paper.
async function readPaper(req, value, now = 'none') {
  if (!managesPaper(req.user) || value === now) return now;
  if (['default', 'none'].includes(value)) return value;
  if (!/^[a-f\d]{24}$/i.test(String(value)) || !(await Letterhead.exists({ _id: value, owner: req.companyOwnerId }))) throw fail(400, 'Choose a letterhead from the list.');
  return String(value);
}

module.exports = { defaultPaper, readPaper };
