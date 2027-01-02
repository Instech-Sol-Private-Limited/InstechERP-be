const mongoose = require('mongoose');
const Project = require('./Project');

const timeLogSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
  task: { type: mongoose.Schema.Types.ObjectId, ref: 'ProjectTask', default: null },
  ticket: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportTicket', default: null }, // client support
  date: { type: Date, default: Date.now },
  hours: { type: Number, required: true, min: 0, max: 24 },
  taskTitle: { type: String, required: true, trim: true, maxlength: 160 },
  taskDetails: { type: String, trim: true, default: '', maxlength: 2000 },
  blockers: { type: String, trim: true, default: '', maxlength: 1000 },
  deliverableLink: { type: String, trim: true, default: '' },
  sprint: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['draft', 'pending', 'submitted', 'approved', 'rejected'], default: 'pending' },
  reviewNote: { type: String, trim: true, default: '', maxlength: 500 }, // why it was rejected
  loggedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

timeLogSchema.index({ task: 1 });
timeLogSchema.index({ ticket: 1 });

async function recalcProjectDelivery(projectId) {
  if (!projectId) return;
  const TimeLog = mongoose.model('TimeLog');
  const ProjectAssignment = mongoose.model('ProjectAssignment');
  const logs = await TimeLog.find({ project: projectId }).select('hours date createdAt').lean();
  const operationalHours = logs.reduce((sum, log) => sum + (Number(log.hours) || 0), 0);
  const last = logs
    .map((log) => new Date(log.date || log.createdAt || Date.now()))
    .sort((a, b) => b - a)[0] || null;
  const activeResourceCount = await ProjectAssignment.distinct('employee', { project: projectId, status: 'active' }).then((ids) => ids.length).catch(() => 0);
  await Project.findByIdAndUpdate(projectId, {
    operationalHours,
    taskUpdateCount: logs.length,
    activeResourceCount,
    lastActivityAt: last,
  });
}

timeLogSchema.pre('findOneAndUpdate', async function (next) {
  const existing = await this.model.findOne(this.getQuery()).select('project').lean();
  this._previousProject = existing?.project;
  // Hours that move to another project leave the ticket behind.
  const to = this.get('project');
  if (to && existing && String(to) !== String(existing.project)) this.set('ticket', null);
  next();
});

timeLogSchema.post('save', async function (doc) { await recalcProjectDelivery(doc.project); });
timeLogSchema.post('findOneAndUpdate', async function (doc) {
  if (this._previousProject && doc && String(this._previousProject) !== String(doc.project)) await recalcProjectDelivery(this._previousProject);
  if (doc) await recalcProjectDelivery(doc.project);
});
timeLogSchema.post('findOneAndDelete', async function (doc) { if (doc) await recalcProjectDelivery(doc.project); });

module.exports = mongoose.model('TimeLog', timeLogSchema);
