// A client meeting shows on the client's own page in BD, so nobody writes the day down twice.
const Lead = require('../../models/Lead');
const Meeting = require('../../models/Meeting');
const { todayKey } = require('../calendar');

async function syncLead(id) {
  if (!id) return;
  const lead = await Lead.findById(id).select('status meetingOn').lean();
  if (!lead || !Lead.OPEN.includes(lead.status)) return;
  const next = await Meeting.findOne({ lead: id, status: 'booked', end: { $gt: new Date() } }).sort('start').select('start').lean();
  if (next) await Lead.updateOne({ _id: id }, { status: 'meeting', meetingOn: todayKey(next.start) });
  else if (lead.status === 'meeting' && lead.meetingOn >= todayKey()) await Lead.updateOne({ _id: id }, { status: 'engaging', meetingOn: null });
}

module.exports = { syncLead };
