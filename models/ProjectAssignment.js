const mongoose = require('mongoose');
const Project = require('./Project');

const projectAssignmentSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
  roleTitle: { type: String, trim: true, default: 'Developer' },
  allocationPercent: { type: Number, default: 100, min: 0, max: 100 },
  status: { type: String, enum: ['active', 'paused', 'completed'], default: 'active' },
  startDate: { type: Date, default: Date.now },
  endDate: { type: Date, default: null },
  notes: { type: String, trim: true, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

projectAssignmentSchema.index({ owner: 1, project: 1, employee: 1 }, { unique: false });

async function recalcResourceCount(projectId) {
  if (!projectId) return;
  const ProjectAssignment = mongoose.model('ProjectAssignment');
  const activeResourceCount = await ProjectAssignment.distinct('employee', { project: projectId, status: 'active' }).then((ids) => ids.length).catch(() => 0);
  await Project.findByIdAndUpdate(projectId, { activeResourceCount, lastActivityAt: new Date() });
}

projectAssignmentSchema.pre('findOneAndUpdate', async function (next) {
  const existing = await this.model.findOne(this.getQuery()).select('project').lean();
  this._previousProject = existing?.project;
  next();
});

projectAssignmentSchema.post('save', async function (doc) { await recalcResourceCount(doc.project); });
projectAssignmentSchema.post('findOneAndUpdate', async function (doc) {
  if (this._previousProject && doc && String(this._previousProject) !== String(doc.project)) await recalcResourceCount(this._previousProject);
  if (doc) await recalcResourceCount(doc.project);
});
projectAssignmentSchema.post('findOneAndDelete', async function (doc) { if (doc) await recalcResourceCount(doc.project); });

module.exports = mongoose.model('ProjectAssignment', projectAssignmentSchema);
