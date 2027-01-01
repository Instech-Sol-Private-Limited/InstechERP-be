const mongoose = require('mongoose');

// What the program itself reports: requests, warnings and errors. Written by utils/logs/logger.js, past this model.
const systemLogSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  level: { type: String, enum: ['Information', 'Warning', 'Error', 'Fatal'], required: true },
  template: { type: String, default: '' },
  message: { type: String, default: '' },
  error: { type: String, default: '' },
  values: { type: mongoose.Schema.Types.Mixed, default: {} },
  request: { type: String, default: null },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { versionKey: false });

systemLogSchema.index({ at: -1 });
systemLogSchema.index({ level: 1, at: -1 });
systemLogSchema.index({ request: 1 });

module.exports = mongoose.model('SystemLog', systemLogSchema);
