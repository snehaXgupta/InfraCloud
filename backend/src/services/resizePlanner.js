/**
 * Builds resize plans and multi-window (7/30/90-day) optimization & unused storage insights (§5.8).
 * Recommendations explain evidence, confidence, expected impact, and savings;
 * no resizing or deletion occurs automatically without explicit approval.
 */
const Integration = require('../models/Integration');
const ResizeRequest = require('../models/ResizeRequest');
const Server = require('../models/Server');
const StorageBucket = require('../models/StorageBucket');
const { getAdapter } = require('./providers');
const { getPlans, findPlan } = require('./planCatalog');
const { rateFor, CURRENCY } = require('./costService');
const { getUtilization } = require('./prometheusService');
const { getDowntimeRequirements, recommend } = require('./resizeService');
const { ENABLE_RESIZE_EXECUTION } = require('../config/env');

const ACTIVE_STATUSES = ['pending_approval', 'queued', 'running'];
const VALID_WINDOWS = [7, 30, 90];

const normalizeWindowDays = (days) => (VALID_WINDOWS.includes(Number(days)) ? Number(days) : 7);

const loadAdapter = async (server) => {
  if (!server.providerRef?.integrationId || !server.providerRef?.instanceId) return null;
  const integration = await Integration.findById(server.providerRef.integrationId).select('+credentials');
  if (!integration) return null;
  return { integration, adapter: getAdapter(integration), instanceId: server.providerRef.instanceId };
};

/** @param server Server document with environmentId populated */
const buildResizePlan = async (server, days = 7) => {
  const windowDays = normalizeWindowDays(days);
  const rate = rateFor(server);
  const known = findPlan(server.provider, server.instanceType);
  const current = {
    type: server.instanceType,
    vcpu: server.compute?.vcpu ?? known?.plan.vcpu,
    ramGb: server.compute?.ramGb ?? known?.plan.ramGb,
    diskGb: server.storage?.diskTotalGb ?? known?.plan.diskGb,
    priceMonthly: rate.monthlyRate,
    priceSource: rate.source,
  };

  let utilization = null;
  try {
    utilization = await getUtilization(server._id, windowDays);
  } catch {
    utilization = null;
  }

  const link = await loadAdapter(server);
  let candidates;
  let warning = null;
  let downtime;
  let supportsDowngrade = true;
  if (link) {
    supportsDowngrade = link.adapter.supportsDowngrade;
    downtime = link.adapter.downtime;
    try {
      candidates = await link.adapter.listUpgradePlans(link.instanceId);
    } catch (err) {
      warning = `Could not load sizes from ${link.integration.provider}: ${err.message}`;
      candidates = [];
    }
  } else {
    candidates = getPlans(server.provider).plans.filter((p) => p.type !== server.instanceType);
    downtime = getDowntimeRequirements(server.provider).downtimeExpected;
  }

  const rec = recommend(utilization, current, candidates, supportsDowngrade);

  let notExecutableReason = null;
  if (!link) notExecutableReason = 'Link this server to a provider account (Integrations) to resize it from the panel. Until then this is a plan only.';
  else if (link.integration.provider !== 'Simulated' && !ENABLE_RESIZE_EXECUTION)
    notExecutableReason = `Resize execution for ${link.integration.provider} is switched off (ENABLE_RESIZE_EXECUTION).`;

  const activeRequest = await ResizeRequest.findOne({ serverId: server._id, status: { $in: ACTIVE_STATUSES } })
    .select('status toPlan createdAt')
    .lean();

  const environmentType = server.environmentId?.type || null;

  return {
    server: { id: server._id, name: server.name, provider: server.provider, region: server.region, environmentType },
    windowDays,
    current,
    currency: server.cost?.currency || CURRENCY,
    utilization,
    recommendation: rec,
    candidates: candidates
      .map((p) => ({
        ...p,
        monthlyCostDelta: Math.round((p.priceMonthly - (current.priceMonthly || 0)) * 100) / 100,
        recommended: p.type === rec.planType,
      }))
      .sort((a, b) => a.priceMonthly - b.priceMonthly),
    link: link
      ? { integrationId: link.integration._id, integrationName: link.integration.name, provider: link.integration.provider, instanceId: link.instanceId }
      : null,
    supportsDowngrade,
    downtime,
    requiresApproval: environmentType === 'Production',
    executable: !notExecutableReason && !warning,
    notExecutableReason: notExecutableReason || warning,
    activeRequest,
  };
};

/**
 * Scan scoped servers and storage buckets across 7/30/90-day windows for rightsizing & cleanup opportunities.
 */
const getOptimizationFleetInsights = async ({ serverQuery = {}, spaceQuery = {}, days = 30 }) => {
  const windowDays = normalizeWindowDays(days);
  const [servers, buckets] = await Promise.all([
    Server.find(serverQuery).populate('clientId', 'name').select('name provider region instanceType compute storage metricsSummary cost status agent createdAt').lean(),
    StorageBucket.find(spaceQuery).populate('clientId', 'name').select('name provider region quotaGb blobs createdAt updatedAt').lean(),
  ]);

  const serverRecommendations = [];
  for (const srv of servers) {
    const rate = rateFor(srv);
    const known = findPlan(srv.provider, srv.instanceType);
    const current = {
      type: srv.instanceType,
      vcpu: srv.compute?.vcpu ?? known?.plan.vcpu ?? 1,
      ramGb: srv.compute?.ramGb ?? known?.plan.ramGb ?? 1,
      diskGb: srv.storage?.diskTotalGb ?? known?.plan.diskGb ?? 25,
      priceMonthly: rate.monthlyRate || 0,
    };

    let utilization = null;
    try {
      utilization = await getUtilization(srv._id, windowDays);
    } catch {
      utilization = null;
    }

    const fallbackCpu = srv.metricsSummary?.cpuUsage;
    const fallbackMem = srv.metricsSummary?.memoryUsage;
    const diskPct = srv.metricsSummary?.diskUsage;
    const p95Cpu = utilization?.p95Cpu ?? (typeof fallbackCpu === 'number' ? fallbackCpu : null);
    const p95Mem = utilization?.p95Memory ?? (typeof fallbackMem === 'number' ? fallbackMem : null);
    const confidence = utilization ? (windowDays >= 30 ? 'High' : 'Medium') : 'Low (snapshot only)';

    const candidates = getPlans(srv.provider).plans.filter((p) => p.type !== srv.instanceType);
    const rec = p95Cpu != null && p95Mem != null
      ? recommend({ p95Cpu, p95Memory: p95Mem }, current, candidates, srv.provider !== 'DigitalOcean')
      : null;

    if (typeof diskPct === 'number' && diskPct >= 80) {
      serverRecommendations.push({
        id: String(srv._id),
        resourceType: 'server',
        name: srv.name,
        clientName: srv.clientId?.name || 'Workspace',
        provider: srv.provider,
        signal: 'High disk utilization',
        recommendation: 'Plan disk cleanup or storage expansion',
        evidence: `Root disk at ${diskPct}% (${current.diskGb} GB total)`,
        confidence,
        estimatedMonthlySavings: 0,
        impact: 'Prevents service outage from full disk',
      });
    } else if (rec?.action === 'Downscale possible' || (p95Cpu != null && p95Cpu < 15 && p95Mem != null && p95Mem < 25)) {
      const target = candidates.find((c) => c.type === rec?.planType);
      const savings = target && current.priceMonthly > target.priceMonthly
        ? Math.round((current.priceMonthly - target.priceMonthly) * 100) / 100
        : 0;
      serverRecommendations.push({
        id: String(srv._id),
        resourceType: 'server',
        name: srv.name,
        clientName: srv.clientId?.name || 'Workspace',
        provider: srv.provider,
        signal: p95Cpu < 15 ? 'Low-activity / mostly idle server' : 'Persistently low CPU & memory',
        recommendation: target ? `Downsize ${current.type} → ${target.type}` : 'Review if server size or instance is still needed',
        evidence: `${windowDays}d p95 CPU ${p95Cpu}%, p95 Memory ${p95Mem}%`,
        confidence,
        estimatedMonthlySavings: savings,
        impact: savings > 0 ? `Save ~$${savings}/mo (requires resize approval)` : 'Candidate for downsizing or consolidation',
      });
    } else if (rec?.action === 'Upgrade recommended') {
      const target = candidates.find((c) => c.type === rec?.planType);
      serverRecommendations.push({
        id: String(srv._id),
        resourceType: 'server',
        name: srv.name,
        clientName: srv.clientId?.name || 'Workspace',
        provider: srv.provider,
        signal: 'Persistently high compute utilization',
        recommendation: target ? `Upgrade ${current.type} → ${target.type}` : 'Evaluate larger compute tier',
        evidence: `${windowDays}d p95 CPU ${p95Cpu}%, p95 Memory ${p95Mem}%`,
        confidence,
        estimatedMonthlySavings: 0,
        impact: 'Reduces latency & saturation risk',
      });
    }
  }

  const now = Date.now();
  const cutoffMs = windowDays * 86400000;
  const storageRecommendations = [];

  for (const b of buckets) {
    const blobs = b.blobs || [];
    const totalBytes = blobs.reduce((s, x) => s + (Number(x.sizeBytes) || 0), 0);
    const quotaBytes = (b.quotaGb || 250) * 1024 * 1024 * 1024;
    const usedPct = Math.round((totalBytes / quotaBytes) * 1000) / 10;
    const latestMod = blobs.reduce((max, x) => {
      const t = x.lastModified ? new Date(x.lastModified).getTime() : 0;
      return t > max ? t : max;
    }, new Date(b.createdAt).getTime());
    const ageDays = Math.floor((now - latestMod) / 86400000);

    if (blobs.length === 0 && now - new Date(b.createdAt).getTime() >= 7 * 86400000) {
      storageRecommendations.push({
        id: String(b._id),
        resourceType: 'space',
        name: b.name,
        clientName: b.clientId?.name || 'Workspace',
        provider: b.provider,
        signal: 'Unattached or empty storage bucket',
        recommendation: 'Review for deletion or cleanup',
        evidence: `0 blobs present since ${new Date(b.createdAt).toLocaleDateString()}`,
        confidence: 'High',
        estimatedMonthlySavings: 0,
        impact: 'Removes unused cloud bucket clutter (requires manual deletion)',
      });
    } else if (blobs.length > 0 && now - latestMod >= cutoffMs) {
      storageRecommendations.push({
        id: String(b._id),
        resourceType: 'space',
        name: b.name,
        clientName: b.clientId?.name || 'Workspace',
        provider: b.provider,
        signal: `No storage writes in ${ageDays} days`,
        recommendation: 'Move blobs to Archive tier or clean up stale backups',
        evidence: `${blobs.length} blobs (${(totalBytes / (1024 * 1024)).toFixed(1)} MB), last modified ${ageDays}d ago`,
        confidence: windowDays >= 30 ? 'High' : 'Medium',
        estimatedMonthlySavings: 0,
        impact: 'Lowers cold storage cost',
      });
    } else if (b.quotaGb >= 200 && usedPct < 2) {
      storageRecommendations.push({
        id: String(b._id),
        resourceType: 'space',
        name: b.name,
        clientName: b.clientId?.name || 'Workspace',
        provider: b.provider,
        signal: 'Over-allocated quota',
        recommendation: `Lower quota from ${b.quotaGb} GB closer to active usage`,
        evidence: `${usedPct}% used (${blobs.length} blobs)`,
        confidence: 'Medium',
        estimatedMonthlySavings: 0,
        impact: 'Aligns quota with actual footprint',
      });
    }
  }

  const totalPotentialSavings = Math.round(
    serverRecommendations.reduce((s, r) => s + (r.estimatedMonthlySavings || 0), 0) * 100
  ) / 100;

  return {
    windowDays,
    currency: CURRENCY,
    summary: {
      totalRecommendations: serverRecommendations.length + storageRecommendations.length,
      serverCount: serverRecommendations.length,
      storageCount: storageRecommendations.length,
      estimatedMonthlySavings: totalPotentialSavings,
    },
    serverRecommendations,
    storageRecommendations,
  };
};

module.exports = { buildResizePlan, getOptimizationFleetInsights, loadAdapter, ACTIVE_STATUSES };
