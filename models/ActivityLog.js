const mongoose = require('mongoose');

// One thing that somebody did: a record added, changed or deleted, or a sign-in. It is only ever added to (utils/records).
const activityLogSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // the company
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // empty: the ERP itself
  byName: { type: String, default: '' }, // as it was then
  action: { type: String, enum: ['created', 'changed', 'deleted', 'restored', 'signed_in', 'sign_in_failed', 'signed_out_others', 'flushed'], required: true },
  model: { type: String, default: '' },
  count: { type: Number, default: 1 }, // records; a long list goes over several entries
  // { record, label, about: { model, id }, changes: [{ path, ids, kind, before, after }] }, see utils/records/activity.js
  items: { type: [mongoose.Schema.Types.Mixed], default: [] },
  privateTo: { type: mongoose.Schema.Types.ObjectId, default: null }, // what only its writer may read, such as a decision that is not shared
  request: { type: String, default: null }, // the same on everything that one click did, also in the system log
  ip: { type: String, default: '' },
}, { versionKey: false });

activityLogSchema.index({ at: -1 });
activityLogSchema.index({ action: 1, at: -1 });
activityLogSchema.index({ by: 1, at: -1 });
activityLogSchema.index({ model: 1, at: -1 });
activityLogSchema.index({ 'items.record': 1, at: -1 });

module.exports = mongoose.model('ActivityLog', activityLogSchema);
