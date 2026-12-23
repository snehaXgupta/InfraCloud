const mongoose = require('mongoose');

const DEFAULT_ALERT_RULES = {
  cpuWarning: 85,
  cpuCritical: 95,
  cpuWarningForSec: 600,
  cpuCriticalForSec: 600,
  memoryWarning: 85,
  memoryCritical: 95,
  memoryWarningForSec: 600,
  memoryCriticalForSec: 300,
  diskWarning: 80,
  diskCritical: 90,
  heartbeatGraceSeconds: 180,
  storageWarningPct: 80,
  storageCriticalPct: 90,
  websiteLatencyMs: 2500,
  sslExpiryWarningDays: 14,
  sslExpiryCriticalDays: 3,
  websiteHttpChecksEnabled: true,
  costSpikePercent: 25,
  costMonthlyLimit: 0,
};

const alertRuleSchema = new mongoose.Schema(
  {
    scope: {
      type: String,
      enum: ['global', 'project'],
      required: true,
    },
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      default: null,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      default: null,
    },
    cpuWarning: { type: Number, default: DEFAULT_ALERT_RULES.cpuWarning, min: 1, max: 100 },
    cpuCritical: { type: Number, default: DEFAULT_ALERT_RULES.cpuCritical, min: 1, max: 100 },
    cpuWarningForSec: { type: Number, default: DEFAULT_ALERT_RULES.cpuWarningForSec, min: 0 },
    cpuCriticalForSec: { type: Number, default: DEFAULT_ALERT_RULES.cpuCriticalForSec, min: 0 },
    memoryWarning: { type: Number, default: DEFAULT_ALERT_RULES.memoryWarning, min: 1, max: 100 },
    memoryCritical: { type: Number, default: DEFAULT_ALERT_RULES.memoryCritical, min: 1, max: 100 },
    memoryWarningForSec: { type: Number, default: DEFAULT_ALERT_RULES.memoryWarningForSec, min: 0 },
    memoryCriticalForSec: { type: Number, default: DEFAULT_ALERT_RULES.memoryCriticalForSec, min: 0 },
    diskWarning: { type: Number, default: DEFAULT_ALERT_RULES.diskWarning, min: 1, max: 100 },
    diskCritical: { type: Number, default: DEFAULT_ALERT_RULES.diskCritical, min: 1, max: 100 },
    heartbeatGraceSeconds: { type: Number, default: DEFAULT_ALERT_RULES.heartbeatGraceSeconds, min: 30, max: 3600 },
    storageWarningPct: { type: Number, default: DEFAULT_ALERT_RULES.storageWarningPct, min: 1, max: 100 },
    storageCriticalPct: { type: Number, default: DEFAULT_ALERT_RULES.storageCriticalPct, min: 1, max: 100 },
    websiteLatencyMs: { type: Number, default: DEFAULT_ALERT_RULES.websiteLatencyMs, min: 100, max: 30000 },
    sslExpiryWarningDays: { type: Number, default: DEFAULT_ALERT_RULES.sslExpiryWarningDays, min: 1, max: 90 },
    sslExpiryCriticalDays: { type: Number, default: DEFAULT_ALERT_RULES.sslExpiryCriticalDays, min: 0, max: 30 },
    websiteHttpChecksEnabled: { type: Boolean, default: DEFAULT_ALERT_RULES.websiteHttpChecksEnabled },
    costSpikePercent: { type: Number, default: DEFAULT_ALERT_RULES.costSpikePercent, min: 5, max: 500 },
    costMonthlyLimit: { type: Number, default: DEFAULT_ALERT_RULES.costMonthlyLimit, min: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

alertRuleSchema.index({ scope: 1, projectId: 1 }, { unique: true });

module.exports = {
  AlertRule: mongoose.model('AlertRule', alertRuleSchema),
  DEFAULT_ALERT_RULES,
};
