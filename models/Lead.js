const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

const OPEN = ['new', 'engaging', 'meeting', 'ghosting'];
const SOURCES = ['proposal', 'invite', 'direct', 'returning', 'referral', 'message', 'order', 'linkedin', 'call', 'email'];
const LOST = ['hired_other', 'budget', 'no_answer', 'not_real', 'not_a_fit', 'job_cancelled', 'other'];

// A client who answered. It stays with the same person from the first answer until the project is handed over.
const leadSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    bd: user,
    bdName: text(60), // imported from the old sheet, for somebody without a login
    proposal: { type: mongoose.Schema.Types.ObjectId, ref: 'Proposal', default: null },
    team: { type: String, enum: ['upwork', 'fiverr', 'outreach'], default: 'upwork' },
    prospect: { type: mongoose.Schema.Types.ObjectId, ref: 'Prospect', default: null }, // from the outreach team
    clientName: { ...text(120), required: [true, "Write the client's name"] },
    country: text(80),
    profile: text(60),
    source: { type: String, enum: SOURCES, default: 'proposal' },
    gig: text(60), // Fiverr only
    niche: text(60),
    title: text(300),
    link: text(500),
    clientBudget: text(120), // as the job post says it, such as "$15 to $25 an hour"
    offer: text(120), // what was proposed
    scopeLink: text(500),
    proposalSentOn: day,
    repliedOn: { ...day, required: [true, 'Choose the day the client answered'] },
    meetingOn: day,
    met: { type: Boolean, default: false },
    lastContactOn: day,
    followUpOn: day,
    status: { type: String, enum: [...OPEN, 'won', 'dead'], default: 'new' },
    lostWhy: { type: String, enum: ['', ...LOST], default: '' },
    closedOn: day, // won or dead
    value: { type: Number, min: [0, 'The value cannot be negative'], default: null },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'USD' },
    notes: [{ day: { ...day, required: true }, by: user, byName: text(60), text: { ...text(2000), required: [true, 'Write what was said'] } }],
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null }, // once it is handed over
    draft: { type: mongoose.Schema.Types.Mixed, default: null }, // a handover that is not finished yet
    draftOn: day,
  },
  { timestamps: true },
);

leadSchema.index({ owner: 1, status: 1, followUpOn: 1 });
leadSchema.index({ owner: 1, bd: 1, repliedOn: -1 });
leadSchema.index({ project: 1 });

module.exports = mongoose.model('Lead', leadSchema);
module.exports.OPEN = OPEN;
