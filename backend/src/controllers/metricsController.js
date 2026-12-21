const Server = require('../models/Server');
const MetricSample = require('../models/MetricSample');
const { getServerMetrics: queryPrometheus } = require('../services/prometheusService');
const { generateTimeSeriesMetrics } = require('../services/metricService');

// Simulated charts are strictly opt-in (only when METRICS_SIMULATION_FALLBACK=true).
const simulationAllowed = () => process.env.METRICS_SIMULATION_FALLBACK === 'true';

const RANGE_MS = {
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 24 * 60 * 60 * 1000,
  '30d': 24 * 60 * 60 * 1000,
};

const queryHeartbeatSamples = async (serverId, timeRange) => {
  const windowMs = RANGE_MS[timeRange] || RANGE_MS['1h'];
  const since = new Date(Date.now() - windowMs);
  const rows = await MetricSample.find({ serverId, createdAt: { $gte: since } })
    .sort({ createdAt: 1 })
    .limit(360)
    .lean();

  if (!rows.length) return null;

  const last = rows[rows.length - 1];
  const isStale = Date.now() - new Date(last.createdAt).getTime() > 60 * 1000;

  const fmtLabel = (d) =>
    d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: ['5m', '15m'].includes(timeRange) ? '2-digit' : undefined,
    });

  // Insert null break markers whenever telemetry stops for >25s (e.g. during a reboot)
  const series = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const d = new Date(r.createdAt);
    if (i > 0) {
      const prevMs = new Date(rows[i - 1].createdAt).getTime();
      const gapMs = d.getTime() - prevMs;
      if (gapMs > 25 * 1000) {
        const mid = new Date(prevMs + Math.floor(gapMs / 2));
        series.push({
          timestamp: mid.toISOString(),
          label: fmtLabel(mid),
          cpu: null,
          memory: null,
          disk: null,
          networkIn: null,
          networkOut: null,
          load1: null,
        });
      }
    }
    series.push({
      timestamp: d.toISOString(),
      label: fmtLabel(d),
      cpu: r.cpu,
      memory: r.memory,
      disk: r.disk,
      networkIn: r.networkIn,
      networkOut: r.networkOut,
      load1: r.load1,
    });
  }

  return {
    lastSampleAt: last.createdAt,
    isStale,
    current: {
      cpu: last.cpu,
      memory: last.memory,
      disk: last.disk,
      load1: last.load1,
      networkIn: last.networkIn,
      networkOut: last.networkOut,
    },
    series,
  };
};

// @desc    Get historical time-series metrics for a server
// @route   GET /api/servers/:id/metrics
// @access  Private
const getServerMetrics = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { timeRange = '1h' } = req.query;

    const server = await Server.findById(id);
    if (!server) {
      return res.status(404).json({ success: false, error: 'Server not found' });
    }

    const serverInfo = {
      id: server._id,
      name: server.name,
      status: server.status,
      lastHeartbeat: server.agent?.lastHeartbeat,
      isLiveAgent: server.agent?.isLiveAgent || false,
    };

    let prom = null;
    let promError = null;
    try {
      prom = await queryPrometheus(server._id, timeRange);
    } catch (err) {
      promError = err.name === 'TimeoutError' || err.cause ? 'Prometheus unreachable' : err.message;
    }

    if (prom?.hasData) {
      return res.json({
        success: true,
        data: {
          timeRange,
          source: 'prometheus',
          lastSampleAt: prom.lastSampleAt,
          isStale: prom.isStale,
          server: serverInfo,
          currentSummary: {
            ...prom.current,
            agentVersion: server.agent?.version,
            heartbeat: server.agent?.status,
            isLiveAgent: serverInfo.isLiveAgent,
          },
          series: prom.series,
        },
      });
    }

    // Live agent heartbeat samples (instant telemetry even before vmagent/Prometheus catches up)
    const hb = await queryHeartbeatSamples(server._id, timeRange);
    if (hb) {
      return res.json({
        success: true,
        data: {
          timeRange,
          source: 'agent-heartbeat',
          lastSampleAt: hb.lastSampleAt,
          isStale: hb.isStale,
          server: serverInfo,
          currentSummary: {
            ...hb.current,
            agentVersion: server.agent?.version,
            heartbeat: server.agent?.status,
            isLiveAgent: serverInfo.isLiveAgent,
          },
          series: hb.series,
        },
      });
    }

    if (simulationAllowed()) {
      return res.json({
        success: true,
        data: {
          ...generateTimeSeriesMetrics(server, timeRange),
          source: 'simulated',
          sourceReason: promError || 'No samples in Prometheus for this server yet',
        },
      });
    }

    res.json({
      success: true,
      data: {
        timeRange,
        source: 'none',
        sourceReason: promError || 'No samples received yet — install and start the host agent',
        lastSampleAt: null,
        isStale: true,
        server: serverInfo,
        currentSummary: null,
        series: [],
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { getServerMetrics };
