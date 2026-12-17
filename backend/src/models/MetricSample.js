const mongoose = require('mongoose');

/**
 * Rolling 24-hour time-series samples recorded from live infra-agent heartbeats.
 * Enables instant real-time charts as soon as the agent connects, and acts as
 * a live fallback when Prometheus is unavailable (e.g. local dev without Docker).
 */
const metricSampleSchema = new mongoose.Schema(
  {
    serverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Server',
      required: true,
      index: true,
    },
    cpu: { type: Number, default: 0 },
    memory: { type: Number, default: 0 },
    disk: { type: Number, default: 0 },
    load1: { type: Number, default: 0 },
    networkIn: { type: Number, default: 0 },
    networkOut: { type: Number, default: 0 },
    createdAt: {
      type: Date,
      default: Date.now,
      expires: 60 * 60 * 24, // 24-hour TTL
    },
  },
  { versionKey: false }
);

metricSampleSchema.index({ serverId: 1, createdAt: -1 });

module.exports = mongoose.model('MetricSample', metricSampleSchema);
