const mongoose = require('mongoose');

const day = { type: String, match: [/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'], required: [true, 'Choose when it starts and ends'] };

// One or two weeks of work on a project. Its tasks are the normal ProjectTasks that point to it.
const sprintSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    name: { type: String, required: [true, 'Give the sprint a name'], trim: true, maxlength: 60 },
    goal: { type: String, trim: true, maxlength: 300, default: '' },
    startOn: day,
    endOn: day,
    status: { type: String, enum: ['planned', 'active', 'done'], default: 'planned' },
    finishedOn: { ...day, required: false, default: null },
    // How it ended. Unfinished tasks move on, so this can't be counted afterwards.
    result: { tasks: { type: Number, default: 0 }, done: { type: Number, default: 0 } },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

sprintSchema.pre('validate', function (next) {
  if (this.startOn && this.endOn && this.endOn < this.startOn) this.invalidate('endOn', 'The end cannot be before the start');
  next();
});

sprintSchema.index({ project: 1, status: 1 });
// A project runs one sprint at a time.
sprintSchema.index({ project: 1 }, { name: 'one_active_sprint', unique: true, partialFilterExpression: { status: 'active' } });

module.exports = mongoose.model('Sprint', sprintSchema);
