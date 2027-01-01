const mongoose = require('mongoose');

const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });
const MINUTES = [15, 30, 45, 60];
const CELL = 15 * 60 * 1000;

// A meeting with the founder (the Super Admin, who is also the `owner`): with a client, or to talk something over.
const meetingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['client', 'team'], required: true },
    title: { ...text(120), required: [true, 'Write what it is about'] },
    text: text(2000),
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    clientName: text(120),
    clientZone: text(60), // such as America/New_York
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    place: { type: String, enum: ['online', 'phone', 'office'], default: 'online' },
    link: text(500), // empty: the founder's own meeting link
    status: { type: String, enum: ['asked', 'booked', 'declined', 'cancelled'], required: true },
    answer: text(1000), // why it was declined or cancelled
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    remindedAt: { type: Date, default: null },
    // The quarters of an hour it takes, while it takes any. The index below makes sure nobody else gets the same one,
    // also when two people press Book at the same moment.
    held: { type: Boolean, default: true },
    cells: [Date],
  },
  { timestamps: true },
);

meetingSchema.pre('validate', function takeTime(next) {
  this.held = ['asked', 'booked'].includes(this.status);
  this.cells = [];
  if (this.held) for (let at = Math.floor(this.start / CELL) * CELL; at < this.end.getTime(); at += CELL) this.cells.push(new Date(at));
  next();
});

meetingSchema.index({ owner: 1, cells: 1 }, { unique: true, partialFilterExpression: { held: true } });
meetingSchema.index({ owner: 1, start: -1 });
meetingSchema.index({ status: 1, remindedAt: 1, start: 1 });

module.exports = mongoose.model('Meeting', meetingSchema);
Object.assign(module.exports, { MINUTES });
