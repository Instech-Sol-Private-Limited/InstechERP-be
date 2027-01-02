const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], default: null };
const title = { type: String, required: [true, 'Write what it is'], trim: true, maxlength: 200 };
const finished = { doneOn: day, doneBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null } };
const REASONS = { first: 'First date', revision: 'The client asked for a revision', client: 'The client answered late', scope: 'More work was agreed', ours: 'We need more time', other: 'Something else' };
const LEVELS = ['low', 'medium', 'high'];
const text = (max) => ({ type: String, trim: true, maxlength: max, default: '' });

// Everything about running a project that has nothing to do with money, so developers may read it too.
const projectPlanSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, unique: true },

    // The scope document. The in and out lists are fixed once the brief is agreed; after that only a change request adds to them.
    brief: {
      overview: text(6000),
      design: text(3000),
      included: [text(300)],
      excluded: [text(300)],
      notes: text(3000),
      technology: text(120),
      website: text(300),
      channel: text(120), // where the client is spoken to
      access: text(300), // who holds the logins, never the logins themselves
      lockDate: day,
      links: [{ _id: false, label: { type: String, trim: true, maxlength: 80, default: '' }, url: { type: String, required: [true, 'Add the address of the link'], trim: true, maxlength: 500, match: [/^https?:\/\/\S+$/, 'A link starts with https://'] } }],
    },
    agreedOn: day,
    agreedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // BD makes the project, the project manager accepts it. `withBd` = a question was asked, and BD answers next.
    review: {
      sentOn: day,
      sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      withBd: { type: Boolean, default: false },
      acceptedOn: day,
      acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      notes: [{ _id: false, day, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, text: { type: String, required: [true, 'Write your question or answer'], trim: true, maxlength: 2000 } }],
    },

    // `planned` is the date that was agreed. `due` can move, but lateness is measured against `planned`.
    milestones: [{ title, startOn: day, due: { ...day, required: [true, 'Choose a date'] }, planned: day, revisedOn: day, blocker: text(300), note: text(500), ...finished }],
    // Every change of the deadline and every revision, with its reason. The first deadline stays on record here.
    timeline: [{
      _id: false, day, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      reason: { type: String, enum: Object.keys(REASONS), required: [true, 'Choose the reason'] },
      text: text(1000),
      what: { type: String, enum: ['deadline', 'milestone', 'revision'], required: true }, // whose dates `from` and `to` are; a revision alone has none
      from: day, to: day,
      milestone: text(200), // the one that was revised or moved, by name, so it still reads well after it is deleted
      moved: { type: Number, default: 0 }, // how many milestones moved along
    }],
    // What the client still has to give.
    materials: [{ title, due: day, note: text(500), ...finished }],
    risks: [{ title, likelihood: { type: String, enum: LEVELS, default: 'medium' }, impact: { type: String, enum: LEVELS, default: 'medium' }, response: text(500), ...finished }],
    // Before the project is delivered.
    checklist: [{ title, group: text(60), skipped: { type: Boolean, default: false }, ...finished }],

    // How many cards a column of the scrum board should hold at most.
    limits: { in_progress: { type: Number, default: null }, review: { type: Number, default: null } },

    deliveredOn: day,
    deliveredLate: { type: Boolean, default: null }, // null = there was no deadline
    acceptedOn: day,
    supportUntil: day, // free after delivery, or paid: see `support`
    support: {
      from: day, // empty = the day of delivery
      kind: { type: String, enum: ['free', 'paid'], default: 'free' },
      hours: { type: Number, min: 0, default: null }, // in a month, empty = no limit
      targets: { type: mongoose.Schema.Types.Mixed, default: undefined }, // { urgent: { answer, solve } } in office hours, empty = the usual ones (utils/support/clock.js)
      note: text(1000),
      toldMonth: { type: String, default: '' }, // the month somebody was told that the hours are used up
    },
    rating: { type: Number, min: 1, max: 5, default: null }, // from the client
    feedback: text(1000),
    lessons: text(2000),
  },
  { timestamps: true },
);

projectPlanSchema.index({ owner: 1 });

module.exports = mongoose.model('ProjectPlan', projectPlanSchema);
module.exports.LEVELS = LEVELS;
module.exports.REASONS = REASONS;
