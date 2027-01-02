const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });
const count = (label, max = 10000) => ({ type: Number, min: [0, `${label} cannot be negative`], max, default: 0 });

const PLACES = ['', '1-5', '5-10', '10-15', '15-20', '20-50', '50+'];
const EXTRAS = ['portfolio', 'prototype', 'video', 'audit'];
const CLOSED = ['job_cancelled', 'hired_other', 'no_answer', 'withdrawn'];

// One line of the daily log: a proposal somebody sent on Upwork, or an offer on Fiverr. When the client answers, it becomes a lead.
const proposalSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    byName: text(60), // imported from the old sheet, for somebody without a login
    sentOn: { ...day, required: [true, 'Choose the day it was sent'] },
    team: { type: String, enum: ['upwork', 'fiverr'], default: 'upwork' },
    profile: { ...text(60), required: [true, 'Choose the profile'] },
    title: { ...text(300), required: [true, 'Write the job title'] },
    gig: text(60), // Fiverr only
    offer: text(120), // Fiverr only: what was offered
    link: text(500),
    country: text(80),
    clientHistory: text(500),
    strategy: { type: String, enum: ['', 'quick', 'quality'], default: 'quality' },
    place: { type: String, enum: PLACES, default: '' }, // how many proposals the job already had
    extras: [{ type: String, enum: EXTRAS }], // what was added to it
    connects: count('Connects'), // all of them, the boost included
    boost: count('The boost'),
    refunded: count('Refunded connects'),
    interviewing: { type: Number, min: 0, max: 10000, default: null },
    invites: { type: Number, min: 0, max: 10000, default: null },
    activity: text(1000),
    viewedOn: day,
    closedOn: day,
    closedWhy: { type: String, enum: ['', ...CLOSED], default: '' },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
  },
  { timestamps: true },
);

proposalSchema.pre('validate', function (next) {
  if (this.refunded > this.connects) this.invalidate('refunded', 'More connects came back than were spent');
  if (this.boost > this.connects) this.invalidate('boost', 'Total connects include the boost, so the total cannot be smaller');
  next();
});

proposalSchema.index({ owner: 1, sentOn: -1 });
proposalSchema.index({ owner: 1, by: 1, sentOn: -1 });

module.exports = mongoose.model('Proposal', proposalSchema);
