const Server = require('../models/Server');
const MetricSample = require('../models/MetricSample');
const Operation = require('../models/Operation');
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

  // Insert null break markers whenever telemetry stops for >20s (e.g. during a reboot)
  const series = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const d = new Date(r.createdAt);
    if (i > 0) {
      const prevMs = new Date(rows[i - 1].createdAt).getTime();
      const gapMs = d.getTime() - prevMs;
      if (gapMs > 20 * 1000) {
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
          isRebootGap: true,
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

const FULL_RANGE_MS = {
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

const nullMetricsRow = (point, isRebootGap = false) => ({
  ...point,
  cpu: null,
  memory: null,
  disk: null,
  networkIn: null,
  networkOut: null,
  load1: null,
  ...(point.load5 !== undefined ? { load5: null } : {}),
  ...(point.load15 !== undefined ? { load15: null } : {}),
  ...(isRebootGap ? { isRebootGap: true } : {}),
});

/**
 * Ensures any Reboot / Resize operation in the queried time window leaves a visible null gap
 * on the telemetry chart, even when a fast reboot completes inside a Prometheus rate/step window.
 */
const applyOperationRebootBreaks = async (series, serverId, timeRange) => {
  if (!Array.isArray(series) || series.length === 0) return series;
  const windowMs = FULL_RANGE_MS[timeRange] || FULL_RANGE_MS['1h'];
  const since = new Date(Date.now() - windowMs - 15 * 60 * 1000);

  const ops = await Operation.find({
    serverId,
    operationType: { $in: ['Reboot', 'Resize'] },
    status: { $in: ['Running', 'Verifying', 'Succeeded'] },
    createdAt: { $gte: since },
  })
    .select('startedAt dispatchedAt queuedAt createdAt completedAt status')
    .sort({ createdAt: 1 })
    .lean();

  if (!ops.length) return series;

  const windows = ops.map((op) => {
    const startMs = new Date(op.startedAt || op.dispatchedAt || op.queuedAt || op.createdAt).getTime();
    const rawEndMs = op.completedAt ? new Date(op.completedAt).getTime() : Math.min(Date.now(), startMs + 15 * 60 * 1000);
    return { startMs, endMs: Math.max(rawEndMs, startMs + 5000) };
  });

  // 1. Clear any telemetry point sampled strictly while the server was rebooting/verifying.
  const cleared = series.map((pt) => {
    const ms = pt.timestamp ? new Date(pt.timestamp).getTime() : NaN;
    if (!Number.isFinite(ms)) return pt;
    const inReboot = windows.some((w) => ms > w.startMs && ms < w.endMs);
    return inReboot ? nullMetricsRow(pt, true) : pt;
  });

  // 2. If a reboot happened entirely between two adjacent non-null points, insert a null break point.
  const formatTimeLabel = (d) =>
    ['7d', '30d'].includes(timeRange)
      ? d.toLocaleDateString([], { month: 'short', day: 'numeric' })
      : d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: ['5m', '15m'].includes(timeRange) ? '2-digit' : undefined,
      });

  const result = [];
  for (let i = 0; i < cleared.length; i++) {
    const curr = cleared[i];
    if (i > 0) {
      const prev = result[result.length - 1];
      const prevHasData = prev && prev.cpu !== null && prev.cpu !== undefined;
      const currHasData = curr && curr.cpu !== null && curr.cpu !== undefined;
      if (prevHasData && currHasData) {
        const prevMs = new Date(prev.timestamp).getTime();
        const currMs = new Date(curr.timestamp).getTime();
        const crossed = windows.find((w) => prevMs <= w.startMs && currMs >= w.startMs);
        if (crossed) {
          const gapMs = Math.min(currMs - 1, Math.max(prevMs + 1, Math.round((prevMs + currMs) / 2)));
          const gapDate = new Date(gapMs);
          result.push(
            nullMetricsRow(
              {
                timestamp: gapDate.toISOString(),
                label: formatTimeLabel(gapDate),
              },
              true
            )
          );
        }
      }
    }
    result.push(curr);
  }
  return result;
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
      const seriesWithBreaks = await applyOperationRebootBreaks(prom.series, server._id, timeRange);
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
          series: seriesWithBreaks,
        },
      });
    }

    // Live agent heartbeat samples (instant telemetry even before vmagent/Prometheus catches up)
    const hb = await queryHeartbeatSamples(server._id, timeRange);
    if (hb) {
      const seriesWithBreaks = await applyOperationRebootBreaks(hb.series, server._id, timeRange);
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
          series: seriesWithBreaks,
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
