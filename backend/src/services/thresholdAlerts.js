/**
 * Threshold & Extended Alerting Engine (§5.9 & §7.5).
 *
 * - Evaluates CPU, Memory, Disk, and Heartbeat using Global or Per-Project AlertRules.
 * - Sweeps Storage usage, Website HTTP status / latency, SSL expiry, and Cost spikes.
 * - Auto-resolves open alerts and sends recovery emails when metrics return to normal.
 */
const Alert = require('../models/Alert');
const { AlertRule, DEFAULT_ALERT_RULES } = require('../models/AlertRule');
const Server = require('../models/Server');
const StorageBucket = require('../models/StorageBucket');
const CostSnapshot = require('../models/CostSnapshot');
const { sendAlertEmail } = require('./emailService');
const { logAudit } = require('./auditService');

// ALERT_DURATION_SCALE shortens every duration for demos/tests (e.g. 0.05 → 10 min becomes 30 s).
const scale = Number(process.env.ALERT_DURATION_SCALE || 1);
const ENV_HEARTBEAT_GRACE = process.env.HEARTBEAT_GRACE_SECONDS ? Number(process.env.HEARTBEAT_GRACE_SECONDS) : null;

const RULES = {
  CPU: { warning: 85, critical: 95, warningFor: 600, criticalFor: 600 },
  Memory: { warning: 85, critical: 95, warningFor: 600, criticalFor: 300 },
  Disk: { warning: 80, critical: 90, warningFor: 0, criticalFor: 0 },
};

const breachStarts = new Map(); // `${serverId}:${metric}:${severity}` → ms
const ruleCache = new Map(); // key → { at, rule }
const RULE_CACHE_MS = 10 * 1000;

const invalidateRuleCache = () => ruleCache.clear();

const getEffectiveRules = async (projectId = null) => {
  const key = projectId ? String(projectId) : 'global';
  const hit = ruleCache.get(key);
  if (hit && Date.now() - hit.at < RULE_CACHE_MS) return hit.rule;

  const projectDoc = projectId ? await AlertRule.findOne({ scope: 'project', projectId }).lean() : null;
  const globalDoc = projectDoc ? null : await AlertRule.findOne({ scope: 'global' }).lean();
  const baseGlobal = projectDoc ? await AlertRule.findOne({ scope: 'global' }).lean() : globalDoc;
  const rule = {
    ...DEFAULT_ALERT_RULES,
    ...(baseGlobal || {}),
    ...(projectDoc || {}),
  };
  ruleCache.set(key, { at: Date.now(), rule });
  return rule;
};

const severityFor = (rule, value) =>
  value > rule.critical ? 'Critical' : value > rule.warning ? 'Warning' : null;

const notify = (target, alert, recovered = false) =>
  sendAlertEmail({
    clientId: target.clientId,
    serverName: target.name,
    ip: target.network?.publicIp || target.endpoint || '',
    severity: recovered ? 'Info' : alert.severity,
    metric: alert.metric,
    currentValue: alert.currentValue,
    threshold: alert.threshold,
    message: recovered ? `RECOVERED: ${alert.message}` : alert.message,
  }).catch((err) => console.error('[Alert Email Error]', err.message));

const buildDedupFilter = (target, metric, extraFilter = {}) => {
  const f = { metric, status: { $ne: 'resolved' }, ...extraFilter };
  if (target.spaceId && !target.serverId) f.spaceId = target.spaceId;
  else f.serverId = target.serverId || target._id;
  if (target.domain) f.domain = target.domain;
  return f;
};

const openAlert = async (target, { metric, severity, value, threshold, message, extraFilter = {} }) => {
  const dedup = buildDedupFilter(target, metric, extraFilter);
  const existing = await Alert.findOne(dedup);

  if (existing) {
    if (existing.severity === 'Warning' && severity === 'Critical') {
      existing.severity = 'Critical';
      existing.currentValue = String(value);
      existing.threshold = threshold;
      existing.message = message;
      await existing.save();
      notify(target, existing);
    }
    return existing;
  }

  const alert = await Alert.create({
    serverId: target.serverId || (target.spaceId ? undefined : target._id),
    spaceId: target.spaceId || undefined,
    domain: target.domain || undefined,
    clientId: target.clientId,
    projectId: target.projectId,
    environmentId: target.environmentId,
    severity,
    metric,
    currentValue: String(value),
    threshold,
    message,
  });
  notify(target, alert);
  await logAudit({
    clientId: target.clientId,
    action: 'ALERT_OPEN',
    resourceType: 'Alert',
    resourceId: alert._id,
    resourceName: `${target.name} ${metric}${target.domain ? ` (${target.domain})` : ''}`,
    details: { severity, value, threshold },
  });
  return alert;
};

const resolveAlerts = async (target, metric, value, extraFilter = {}) => {
  const dedup = buildDedupFilter(target, metric, extraFilter);
  const open = await Alert.find(dedup);
  for (const alert of open) {
    alert.status = 'resolved';
    alert.resolvedAt = new Date();
    alert.currentValue = String(value);
    await alert.save();
    notify(target, alert, true);
    await logAudit({
      clientId: target.clientId,
      action: 'ALERT_AUTO_RESOLVE',
      resourceType: 'Alert',
      resourceId: alert._id,
      resourceName: `${target.name} ${metric}${target.domain ? ` (${target.domain})` : ''}`,
      details: { value },
    });
  }
};

/** Evaluate one heartbeat sample using Global or Project alert rules. @returns {'healthy'|'warning'|'critical'} */
const evaluateSample = async (server, values) => {
  let worst = 'healthy';
  const now = Date.now();
  const r = await getEffectiveRules(server.projectId);

  const metricRules = {
    CPU: { warning: r.cpuWarning, critical: r.cpuCritical, warningFor: r.cpuWarningForSec, criticalFor: r.cpuCriticalForSec },
    Memory: { warning: r.memoryWarning, critical: r.memoryCritical, warningFor: r.memoryWarningForSec, criticalFor: r.memoryCriticalForSec },
    Disk: { warning: r.diskWarning, critical: r.diskCritical, warningFor: 0, criticalFor: 0 },
  };

  for (const [metric, rule] of Object.entries(metricRules)) {
    const value = values[metric];
    if (typeof value !== 'number') continue;
    const severity = severityFor(rule, value);

    if (severity === 'Critical') worst = 'critical';
    else if (severity === 'Warning' && worst !== 'critical') worst = 'warning';

    for (const level of ['Warning', 'Critical']) {
      const key = `${server._id}:${metric}:${level}`;
      const breached = level === 'Critical' ? severity === 'Critical' : severity !== null;
      if (!breached) {
        breachStarts.delete(key);
        continue;
      }
      if (!breachStarts.has(key)) breachStarts.set(key, now);
    }

    if (!severity) {
      await resolveAlerts(server, metric, `${value}%`);
      continue;
    }

    const sustained = (level) =>
      (now - breachStarts.get(`${server._id}:${metric}:${level}`)) / 1000 >=
      (level === 'Critical' ? rule.criticalFor : rule.warningFor) * scale;
    const level = severity === 'Critical' && sustained('Critical') ? 'Critical' : sustained('Warning') ? 'Warning' : null;

    if (level) {
      const forSeconds = (level === 'Critical' ? rule.criticalFor : rule.warningFor) * scale;
      const limit = level === 'Critical' ? rule.critical : rule.warning;
      const minutes = Math.round(forSeconds / 60);
      await openAlert(server, {
        metric,
        severity: level,
        value: `${value}%`,
        threshold: `>${limit}%${forSeconds ? ` for ${minutes ? `${minutes}m` : `${Math.round(forSeconds)}s`}` : ''}`,
        message: `${metric} at ${value}% on ${server.name} (${server.hostname}) exceeded ${limit}%${forSeconds ? ` for ${minutes ? `${minutes} min` : `${Math.round(forSeconds)} s`}` : ''}.`,
      });
    }
  }

  await resolveAlerts(server, 'Heartbeat', 'online');
  return worst;
};

/** Evaluate a single StorageBucket's quota utilization against rules. */
const evaluateBucketStorageAlert = async (bucket, overrideTotalBytes = null) => {
  if (!bucket) return;
  const rules = await getEffectiveRules(null);
  const quotaGb = Math.max(1, Number(bucket.quotaGb) || 250);
  const totalBytes =
    overrideTotalBytes != null
      ? overrideTotalBytes
      : (bucket.blobs || []).reduce((s, b) => s + (Number(b.sizeBytes) || 0), 0);
  const pct = Math.round((totalBytes / (quotaGb * 1024 * 1024 * 1024)) * 1000) / 10;

  const target = {
    spaceId: bucket._id,
    clientId: bucket.clientId?._id || bucket.clientId,
    name: `Space:${bucket.name}`,
    endpoint: bucket.endpoint,
  };

  if (pct >= rules.storageCriticalPct) {
    await openAlert(target, {
      metric: 'Storage',
      severity: 'Critical',
      value: `${pct}%`,
      threshold: `>=${rules.storageCriticalPct}% of ${quotaGb} GB`,
      message: `Storage bucket '${bucket.name}' (${bucket.provider}) reached ${pct}% of its ${quotaGb} GB quota.`,
    });
  } else if (pct >= rules.storageWarningPct) {
    await openAlert(target, {
      metric: 'Storage',
      severity: 'Warning',
      value: `${pct}%`,
      threshold: `>=${rules.storageWarningPct}% of ${quotaGb} GB`,
      message: `Storage bucket '${bucket.name}' (${bucket.provider}) reached ${pct}% of its ${quotaGb} GB quota.`,
    });
  } else {
    await resolveAlerts(target, 'Storage', `${pct}%`);
  }
};

const isCheckableDomain = (domain = '') => {
  const clean = String(domain || '').trim().toLowerCase();
  if (!clean || clean === 'localhost' || clean.startsWith('*.') || /^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return false;
  return clean.includes('.');
};

/** Sweep Storage, Website HTTP/Latency, SSL Expiry, and Monthly Cost Spikes. */
const sweepExtendedAlerts = async () => {
  const globalRules = await getEffectiveRules(null);

  // 1. Storage bucket usage thresholds
  const buckets = await StorageBucket.find({}).select('name provider quotaGb blobs clientId endpoint').lean();
  for (const b of buckets) {
    await evaluateBucketStorageAlert(b).catch(() => {});
  }

  // 2. Website SSL Expiry + HTTP status/latency
  const servers = await Server.find({ 'websites.0': { $exists: true }, status: { $ne: 'maintenance' } }).lean();
  let httpChecksRun = 0;

  for (const server of servers) {
    const rules = await getEffectiveRules(server.projectId);
    for (const site of server.websites || []) {
      if (!site?.domain) continue;
      const target = {
        _id: server._id,
        serverId: server._id,
        clientId: server.clientId,
        projectId: server.projectId,
        environmentId: server.environmentId,
        domain: site.domain,
        name: server.name,
        network: server.network,
      };

      // 2a. SSL Expiry check
      if (site.ssl && site.sslExpiry) {
        const daysLeft = Math.floor((new Date(site.sslExpiry).getTime() - Date.now()) / 86400000);
        if (daysLeft <= rules.sslExpiryCriticalDays) {
          await openAlert(target, {
            metric: 'SSL Expiry',
            severity: 'Critical',
            value: `${daysLeft}d left`,
            threshold: `<=${rules.sslExpiryCriticalDays}d`,
            message: `SSL certificate for ${site.domain} on ${server.name} expires in ${daysLeft} day(s).`,
          });
        } else if (daysLeft <= rules.sslExpiryWarningDays) {
          await openAlert(target, {
            metric: 'SSL Expiry',
            severity: 'Warning',
            value: `${daysLeft}d left`,
            threshold: `<=${rules.sslExpiryWarningDays}d`,
            message: `SSL certificate for ${site.domain} on ${server.name} expires in ${daysLeft} day(s).`,
          });
        } else {
          await resolveAlerts(target, 'SSL Expiry', `${daysLeft}d left`);
        }
      }

      // 2b. HTTP health & latency check (capped at 20 domains per sweep)
      if (rules.websiteHttpChecksEnabled && httpChecksRun < 20 && isCheckableDomain(site.domain)) {
        httpChecksRun++;
        const proto = site.ssl ? 'https' : 'http';
        const url = `${proto}://${site.domain}`;
        const t0 = Date.now();
        try {
          const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(4000) });
          const latencyMs = Date.now() - t0;

          await resolveAlerts(target, 'Website Down', `HTTP ${res.status}`);

          if (res.status >= 500) {
            await openAlert(target, {
              metric: 'HTTP 500',
              severity: 'Critical',
              value: `HTTP ${res.status}`,
              threshold: 'HTTP < 500',
              message: `${site.domain} returned HTTP ${res.status} on ${server.name}.`,
            });
          } else {
            await resolveAlerts(target, 'HTTP 500', `HTTP ${res.status}`);
          }

          if (latencyMs > rules.websiteLatencyMs) {
            await openAlert(target, {
              metric: 'High Response Time',
              severity: 'Warning',
              value: `${latencyMs}ms`,
              threshold: `>${rules.websiteLatencyMs}ms`,
              message: `${site.domain} response time ${latencyMs}ms exceeded ${rules.websiteLatencyMs}ms on ${server.name}.`,
            });
          } else {
            await resolveAlerts(target, 'High Response Time', `${latencyMs}ms`);
          }
        } catch (err) {
          await openAlert(target, {
            metric: 'Website Down',
            severity: 'Critical',
            value: err.name === 'TimeoutError' ? 'Timeout' : 'Unreachable',
            threshold: 'HTTP reachable',
            message: `${site.domain} is unreachable on ${server.name} (${err.message}).`,
          });
        }
      }
    }
  }

  // 3. Cost Spike alerts (current month accrued/forecast vs previous month or monthly limit)
  const now = new Date();
  const curMonth = now.toISOString().slice(0, 7);
  const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevMonth = prevDate.toISOString().slice(0, 7);
  const [curRows, prevRows] = await Promise.all([
    CostSnapshot.aggregate([
      { $match: { month: curMonth } },
      { $group: { _id: '$serverId', total: { $sum: '$amount' }, avgDaily: { $avg: '$amount' } } },
    ]),
    CostSnapshot.aggregate([
      { $match: { month: prevMonth } },
      { $group: { _id: '$serverId', total: { $sum: '$amount' } } },
    ]),
  ]);

  const prevMap = new Map(prevRows.map((r) => [String(r._id), r.total]));
  const daysInCurMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const serverIds = curRows.map((r) => r._id);
  const serverDocs = await Server.find({ _id: { $in: serverIds } }).select('name clientId projectId environmentId network').lean();
  const srvMap = new Map(serverDocs.map((s) => [String(s._id), s]));

  for (const row of curRows) {
    const srv = srvMap.get(String(row._id));
    if (!srv) continue;
    const rules = await getEffectiveRules(srv.projectId);
    const projected = Math.round((row.avgDaily || 0) * daysInCurMonth * 100) / 100;
    const prevTotal = prevMap.get(String(row._id)) || 0;
    const pctOver = prevTotal > 0 ? Math.round(((projected - prevTotal) / prevTotal) * 100) : 0;

    const overSpike = prevTotal > 0 && pctOver >= rules.costSpikePercent;
    const overLimit = rules.costMonthlyLimit > 0 && projected >= rules.costMonthlyLimit;

    if (overSpike || overLimit) {
      await openAlert(srv, {
        metric: 'Cost Spike',
        severity: overLimit && projected > rules.costMonthlyLimit * 1.25 ? 'Critical' : 'Warning',
        value: `$${projected}/mo`,
        threshold: overLimit ? `>$${rules.costMonthlyLimit}/mo` : `+${rules.costSpikePercent}% vs last month`,
        message: `Projected monthly spend $${projected} on ${srv.name} ${overLimit ? `exceeds limit $${rules.costMonthlyLimit}` : `is +${pctOver}% vs $${prevTotal.toFixed(2)} last month`}.`,
      });
    } else {
      await resolveAlerts(srv, 'Cost Spike', `$${projected}/mo`);
    }
  }
  return { checkedAt: new Date().toISOString(), buckets: buckets.length, httpChecksRun, globalRules };
};

/** Periodic sweep: live agents that stopped reporting go offline with a Critical alert. */
const sweepMissingHeartbeats = async () => {
  const globalRules = await getEffectiveRules(null);
  const graceSeconds = ENV_HEARTBEAT_GRACE || globalRules.heartbeatGraceSeconds || 180;
  const cutoff = new Date(Date.now() - graceSeconds * 1000);
  const silent = await Server.find({
    'agent.isLiveAgent': true,
    'agent.lastHeartbeat': { $lt: cutoff },
    status: { $nin: ['offline', 'maintenance'] },
  });

  for (const server of silent) {
    server.status = 'offline';
    server.agent.status = 'unreachable';
    await server.save();
    await openAlert(server, {
      metric: 'Heartbeat',
      severity: 'Critical',
      value: `last seen ${server.agent.lastHeartbeat.toISOString()}`,
      threshold: `${graceSeconds}s grace`,
      message: `No heartbeat from ${server.name} (${server.hostname}) for over ${Math.round(graceSeconds / 60)} min.`,
    });
  }
};

const startHeartbeatSweeper = () => {
  const timer = setInterval(() => {
    sweepMissingHeartbeats().catch((err) => console.error('[Heartbeat Sweep Error]', err.message));
  }, 30 * 1000);
  timer.unref();
};

const startExtendedAlertSweeper = () => {
  const timer = setInterval(() => {
    sweepExtendedAlerts().catch((err) => console.error('[Extended Alert Sweep Error]', err.message));
  }, 5 * 60 * 1000);
  timer.unref();
};

module.exports = {
  evaluateSample,
  evaluateBucketStorageAlert,
  sweepMissingHeartbeats,
  sweepExtendedAlerts,
  startHeartbeatSweeper,
  startExtendedAlertSweeper,
  getEffectiveRules,
  invalidateRuleCache,
  RULES,
  openAlert,
  resolveAlerts,
};
