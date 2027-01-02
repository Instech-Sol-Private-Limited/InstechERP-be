const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

const CHANNELS = ['linkedin', 'call', 'email'];
const OUTCOMES = ['sent', 'accepted', 'no_answer', 'later', 'interested', 'not_interested', 'stop', 'wrong'];
const CLOSED = ['not_interested', 'stop', 'wrong', 'no_answer', 'not_a_fit'];

// Somebody the outreach team writes to or calls. Once they are interested, they become a lead like everybody else's.
const prospectSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    by: user,
    name: { ...text(120), required: [true, 'Write the name'] },
    company: text(120),
    position: text(120),
    email: { ...text(200), lowercase: true, match: [/^$|^\S+@\S+\.\S+$/, 'This is not a full email address'] },
    phone: text(40),
    linkedin: text(500),
    website: text(500),
    country: text(80),
    niche: text(60),
    list: text(80), // where they were found, such as "Shopify stores UK"
    note: text(1000),
    touches: [{ day: { ...day, required: true }, by: user, channel: { type: String, enum: CHANNELS, required: [true, 'Choose how you reached them'] }, outcome: { type: String, enum: OUTCOMES, required: [true, 'Choose what happened'] }, text: text(2000) }],
    nextOn: day,
    status: { type: String, enum: ['open', 'lead', 'closed'], default: 'open' },
    closedWhy: { type: String, enum: ['', ...CLOSED], default: '' },
    closedOn: day,
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    keys: { type: [String], default: [] }, // the same person, however the address or the number was written
  },
  { timestamps: true },
);

// 0300 1234567 and +92 300 1234567 are the same phone.
function keysOf({ email, phone, linkedin }) {
  const digits = String(phone || '').replace(/\D/g, '');
  const profile = String(linkedin || '').toLowerCase().replace(/^https?:\/\/([a-z]+\.)?linkedin\.com/, '').split(/[?#]/)[0].replace(/\/+$/, '');
  return [email && `email:${String(email).trim().toLowerCase()}`, digits.length >= 7 && `phone:${digits.slice(-10)}`, profile && `linkedin:${profile}`].filter(Boolean);
}

prospectSchema.pre('validate', function (next) {
  this.keys = keysOf(this);
  if (!this.keys.length) this.invalidate('email', 'Add an email address, a phone number or a LinkedIn profile');
  next();
});

prospectSchema.index({ owner: 1, status: 1, nextOn: 1 });
prospectSchema.index({ owner: 1, by: 1, 'touches.day': -1 });
prospectSchema.index({ owner: 1, keys: 1 });

module.exports = mongoose.model('Prospect', prospectSchema);
Object.assign(module.exports, { CHANNELS, CLOSED, keysOf });
