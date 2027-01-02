// What Operations buys. It starts as an expense request with "Operations buys it"; once approved it is ordered and arrives.
const ExpenseRequest = require('../../models/ExpenseRequest');
const { tellDesk, tellUsers } = require('../notify');

const PAGE = '/operations?tab=buying';
const TO_BUY = { status: 'approved', 'buy.state': { $in: ['open', 'ordered'] } };

const approvedToBuy = (request) => request.buy && tellDesk(request.owner, 'operations', { title: `Approved, please buy: ${request.title}`, message: `Asked by ${request.requesterName}.`, link: PAGE });
const tellRequester = (request, title, message = '') => tellUsers(request.owner, [request.requestedBy], { title, message, link: '/portal?tab=requests' });
// The last yes, which is when it could have been ordered.
const approvedAt = (request) => request.steps.reduce((last, s) => (s.at > last ? s.at : last), request.createdAt);

const buyingOf = (owner, filter = {}) => ExpenseRequest.find({ owner, buy: { $ne: null }, ...filter }).populate('requestedBy', 'name').populate('expense', 'status').populate('buy.by', 'name').sort('-createdAt').lean();

module.exports = { PAGE, TO_BUY, approvedAt, approvedToBuy, buyingOf, tellRequester };
