/**
 * DigitalOcean API v2 adapter (https://docs.digitalocean.com/reference/api/api-reference/).
 * Authenticated with the tenant's encrypted API token (Bearer). All calls run server-side only.
 */
const BASE = 'https://api.digitalocean.com/v2';
const PLANS_CACHE_MS = 60 * 60 * 1000;

const createDigitalOceanAdapter = (apiKey) => {
  let plansCache = null;

  const call = async (method, path, body) => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new Error(`DigitalOcean API ${method} ${path} → ${res.status}: ${data.message || text || res.statusText}`);
    }
    return data;
  };

  const listAll = async (path, key) => {
    const out = [];
    for (let page = 1; page <= 50; page++) {
      const sep = path.includes('?') ? '&' : '?';
      const data = await call('GET', `${path}${sep}per_page=200&page=${page}`);
      out.push(...(data[key] || []));
      if (!data.links?.pages?.next) break;
    }
    return out;
  };

  const publicIpOf = (d) =>
    d.networks?.v4?.find((n) => n.type === 'public')?.ip_address || d.networks?.v4?.[0]?.ip_address || '';

  const toInstance = (d) => ({
    id: String(d.id),
    label: d.name,
    ip: publicIpOf(d),
    region: d.region?.slug || '',
    plan: d.size_slug || d.size?.slug || '',
    vcpu: d.vcpus,
    ramGb: Math.round(((d.memory || 0) / 1024) * 10) / 10,
    diskGb: d.disk,
    os: d.image ? `${d.image.distribution} ${d.image.name}` : '',
    availableSizes: d.region?.sizes || [],
    state: d.locked ? 'resizing' : d.status === 'active' ? 'running' : d.status,
    ready: d.status === 'active' && !d.locked,
  });

  const toPlan = (s) => ({
    type: s.slug,
    vcpu: s.vcpus,
    ramGb: Math.round(((s.memory || 0) / 1024) * 10) / 10,
    diskGb: s.disk,
    priceMonthly: s.price_monthly,
    family: s.description || 'Droplet',
    regions: s.regions || [],
    available: s.available !== false,
  });

  const listPlans = async () => {
    if (plansCache && Date.now() - plansCache.at < PLANS_CACHE_MS) return plansCache.plans;
    const raw = await listAll('/sizes', 'sizes');
    const plans = raw.filter((s) => s.available !== false).map(toPlan);
    plansCache = { at: Date.now(), plans };
    return plans;
  };

  return {
    name: 'DigitalOcean',
    supportsDowngrade: false, // disk resize with disk:true is permanent on DigitalOcean
    downtime: 'Power cycle required, usually 1–2 minutes',

    verify: async () => {
      const { account } = await call('GET', '/account');
      return { account: account?.email || account?.uuid || 'DigitalOcean account' };
    },

    listInstances: async () => (await listAll('/droplets', 'droplets')).map(toInstance),

    getInstance: async (id) => toInstance((await call('GET', `/droplets/${encodeURIComponent(id)}`)).droplet),

    listPlans,

    listUpgradePlans: async (id) => {
      const inst = toInstance((await call('GET', `/droplets/${encodeURIComponent(id)}`)).droplet);
      const plans = await listPlans();
      return plans.filter(
        (p) =>
          p.type !== inst.plan &&
          p.diskGb >= (inst.diskGb || 0) &&
          (!inst.region || p.regions.length === 0 || p.regions.includes(inst.region))
      );
    },

    createSnapshot: async (id, description) => {
      const res = await call('POST', `/droplets/${encodeURIComponent(id)}/actions`, {
        type: 'snapshot',
        name: String(description || `pre-resize-${Date.now()}`).slice(0, 64),
      });
      return String(res.action.id);
    },

    getSnapshotStatus: async (actionId) => {
      const { action } = await call('GET', `/actions/${encodeURIComponent(actionId)}`);
      if (action.status === 'completed') return 'complete';
      if (action.status === 'errored') return 'failed';
      return 'pending';
    },

    resizeInstance: async (id, planType) => {
      await call('POST', `/droplets/${encodeURIComponent(id)}/actions`, {
        type: 'resize',
        disk: true,
        size: planType,
      });
    },

    rebootInstance: async (id) => {
      const res = await call('POST', `/droplets/${encodeURIComponent(id)}/actions`, { type: 'reboot' });
      return res.action;
    },
  };
};

module.exports = { createDigitalOceanAdapter };
