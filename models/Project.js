const mongoose = require('mongoose');

const projectSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: [true, 'Project name is required'], trim: true, maxlength: [100, 'Project name cannot exceed 100 characters'] },
    description: { type: String, trim: true, maxlength: [1000, 'Description cannot exceed 1000 characters'] },
    platform: { type: String, required: [true, 'Platform is required'], enum: ['upwork', 'fiverr', 'direct', 'other'] },
    currency: { type: String, enum: ['USD', 'PKR'], default: 'USD' },
    type: { type: String, required: [true, 'Project type is required'], enum: ['hourly', 'fixed'] },
    hourlyRate: { type: Number, default: null, min: [0, 'Hourly rate cannot be negative'] },
    fixedAmount: { type: Number, default: null, min: [0, 'Fixed amount cannot be negative'] },
    status: { type: String, enum: ['active', 'completed', 'paused', 'cancelled'], default: 'active' },
    clientName: { type: String, trim: true, default: null },
    clientEmail: { type: String, trim: true, lowercase: true, default: null },
    priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },
    serviceFeePercent: { type: Number, default: 0, min: 0, max: 100 },
    taxPercent: { type: Number, default: 0, min: 0, max: 100 },
    deadline: { type: Date, default: null },
    tags: { type: [String], default: [] },
    startDate: { type: Date, default: Date.now },
    endDate: { type: Date, default: null },

    // Enterprise delivery controls
    bd: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // who won it
    projectManagers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    deliveryStage: { type: String, enum: ['discovery', 'planning', 'development', 'qa', 'review', 'delivered', 'support'], default: 'development' },
    healthStatus: { type: String, enum: ['on_track', 'at_risk', 'blocked', 'needs_attention'], default: 'on_track' },
    completionPercent: { type: Number, default: 0, min: 0, max: 100 },
    operationalHours: { type: Number, default: 0 },
    taskUpdateCount: { type: Number, default: 0 },
    activeResourceCount: { type: Number, default: 0 },
    lastActivityAt: { type: Date, default: null },

    // Computed finance fields. These should never be shown to project_manager role.
    totalEarned: { type: Number, default: 0 },
    totalHours: { type: Number, default: 0 },
    totalFees: { type: Number, default: 0 },
    netEarned: { type: Number, default: 0 },
    totalEarnedUSD: { type: Number, default: 0 },
    totalEarnedPKR: { type: Number, default: 0 },
    netEarnedUSD: { type: Number, default: 0 },
    netEarnedPKR: { type: Number, default: 0 },
  },
  { timestamps: true }
);

projectSchema.virtual('paymentCount', { ref: 'Payment', localField: '_id', foreignField: 'project', count: true });

projectSchema.index({ user: 1, createdAt: -1 });
projectSchema.index({ projectManagers: 1 });
projectSchema.index({ bd: 1 });

module.exports = mongoose.model('Project', projectSchema);
