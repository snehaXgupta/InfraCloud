import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Globe,
  Search,
  Plus,
  ExternalLink,
  Lock,
  Unlock,
  Trash2,
  Server as ServerIcon,
  Cloud,
  ChevronRight,
} from 'lucide-react';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge, ProviderBadge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { ConfirmDeleteModal } from '../components/common/ConfirmDeleteModal';
import { LoadingSpinner, EmptyState } from '../components/common/LoadingSpinner';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';

export const SitesPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { success, error: showError } = useToast();
  const canManage = ['Platform Admin', 'DevOps / Infrastructure', 'Project Admin', 'Client Admin'].includes(user?.role);

  const [servers, setServers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [engineFilter, setEngineFilter] = useState('all');

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [form, setForm] = useState({
    serverId: '',
    domain: '',
    serverEngine: 'Nginx',
    port: 443,
    ssl: true,
    rootPath: '/var/www/html',
    proxyPass: '',
    phpVersion: 'Node.js 20 LTS',
  });

  const loadServers = async () => {
    try {
      const res = await api.get('/servers');
      if (res.data?.success) {
        const list = res.data.data || [];
        setServers(list);
        if (list.length > 0 && !form.serverId) {
          setForm((prev) => ({ ...prev, serverId: list[0]._id }));
        }
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to load hosted sites');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadServers();
  }, []);

  const allSites = useMemo(() => {
    const rows = [];
    for (const srv of servers) {
      const sites = Array.isArray(srv.websites) ? srv.websites : [];
      sites.forEach((site, idx) => {
        rows.push({
          ...site,
          siteKey: site._id || `${srv._id}-${idx}`,
          routeSiteId: site._id || String(idx),
          serverId: srv._id,
          serverName: srv.name,
          serverStatus: srv.status,
          provider: srv.provider || 'Unknown',
          region: srv.region || '—',
          publicIp: srv.network?.publicIp || '—',
          clientName: srv.clientId?.name || 'Workspace',
          projectName: srv.projectId?.name || '—',
        });
      });
    }
    return rows;
  }, [servers]);

  const DEFAULT_CLOUDS = ['Azure', 'DigitalOcean', 'AWS', 'GCP', 'Vultr', 'Hetzner', 'On-Premise'];
  const DEFAULT_ENGINES = ['Nginx', 'Apache', 'Caddy', 'Node.js'];

  const providers = useMemo(
    () =>
      Array.from(
        new Set([
          ...DEFAULT_CLOUDS,
          ...servers.map((s) => s.provider).filter(Boolean),
          ...allSites.map((s) => s.provider).filter(Boolean),
        ])
      ),
    [servers, allSites]
  );

  const engines = useMemo(
    () =>
      Array.from(
        new Set([
          ...DEFAULT_ENGINES,
          ...allSites.map((s) => s.serverEngine || 'Nginx').filter(Boolean),
        ])
      ),
    [allSites]
  );

  const filteredSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSites.filter((s) => {
      if (providerFilter !== 'all' && s.provider !== providerFilter) return false;
      if (engineFilter !== 'all' && (s.serverEngine || 'Nginx') !== engineFilter) return false;
      if (!q) return true;
      return (
        String(s.domain || '').toLowerCase().includes(q) ||
        String(s.serverName || '').toLowerCase().includes(q) ||
        String(s.publicIp || '').toLowerCase().includes(q) ||
        String(s.provider || '').toLowerCase().includes(q) ||
        String(s.clientName || '').toLowerCase().includes(q)
      );
    });
  }, [allSites, providerFilter, engineFilter, search]);

  const sslCount = allSites.filter((s) => s.ssl || s.port === 443).length;
  const hostServerCount = new Set(allSites.map((s) => s.serverId)).size;

  const handleAddSite = async (e) => {
    e.preventDefault();
    if (!form.serverId || !form.domain.trim()) return;
    setIsSubmitting(true);
    try {
      const res = await api.post(`/servers/${form.serverId}/websites`, {
        domain: form.domain.trim(),
        serverEngine: form.serverEngine,
        port: Number(form.port) || (form.ssl ? 443 : 80),
        ssl: form.ssl,
        rootPath: form.rootPath,
        proxyPass: form.proxyPass || undefined,
        phpVersion: form.phpVersion,
      });
      if (res.data?.success) {
        success(`Site '${form.domain.trim()}' registered`);
        setIsAddOpen(false);
        setForm((prev) => ({
          ...prev,
          domain: '',
          proxyPass: '',
        }));
        loadServers();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to add site');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteSite = async (site) => {
    if (!site?._id || !site?.serverId) {
      showError('Cannot remove auto-discovered site without an ID');
      return;
    }
    try {
      const res = await api.delete(`/servers/${site.serverId}/websites/${site._id}`);
      if (res.data?.success) {
        success(`Site '${site.domain}' removed`);
        loadServers();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to remove site');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <Globe className="w-6 h-6 text-slate-700 dark:text-white" />
            Sites
          </h1>
          <p className="text-xs text-slate-500 dark:text-[#888888] mt-1">
            All hosted websites &amp; applications across your DigitalOcean, Azure, and multi-cloud servers.
          </p>
        </div>

        {canManage && servers.length > 0 && (
          <Button variant="primary" size="sm" onClick={() => setIsAddOpen(true)} leftIcon={<Plus className="w-4 h-4" />}>
            Add Site
          </Button>
        )}
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888888] flex items-center justify-between">
            <span>Total Sites</span>
            <Globe className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{allSites.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888888] flex items-center justify-between">
            <span>SSL / HTTPS</span>
            <Lock className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{sslCount}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888888] flex items-center justify-between">
            <span>Cloud Providers</span>
            <Cloud className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{providers.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888888] flex items-center justify-between">
            <span>Host Servers</span>
            <ServerIcon className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{hostServerCount}</div>
        </Card>
      </div>

      {/* Search & Cloud Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 dark:text-[#666666] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by domain, server, IP, cloud, or client..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors"
          />
        </div>

        <select
          value={providerFilter}
          onChange={(e) => setProviderFilter(e.target.value)}
          className="bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-400 dark:focus:border-white"
        >
          <option value="all">All Clouds</option>
          {providers.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>

        <select
          value={engineFilter}
          onChange={(e) => setEngineFilter(e.target.value)}
          className="bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-400 dark:focus:border-white"
        >
          <option value="all">All Engines</option>
          {engines.map((eng) => (
            <option key={eng} value={eng}>{eng}</option>
          ))}
        </select>
      </div>

      {/* Sites List */}
      {isLoading ? (
        <LoadingSpinner fullPage label="Loading hosted sites across clouds..." />
      ) : filteredSites.length === 0 ? (
        <EmptyState
          icon={Globe}
          title={allSites.length === 0 ? 'No sites registered yet' : 'No matching sites found'}
          description={
            allSites.length === 0
              ? 'Sites discovered by infra-agent or added to your DigitalOcean/Azure servers will appear here.'
              : 'Try adjusting your search or cloud filter.'
          }
          actionLabel={canManage && servers.length > 0 ? 'Add Site' : undefined}
          onAction={canManage && servers.length > 0 ? () => setIsAddOpen(true) : undefined}
        />
      ) : (
        <div className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
              <thead className="bg-slate-50 dark:bg-[#050505] text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888] border-b border-slate-200 dark:border-[#1f1f1f]">
                <tr>
                  <th className="px-4 py-3">Site / Domain</th>
                  <th className="px-4 py-3">Cloud</th>
                  <th className="px-4 py-3">Host Server</th>
                  <th className="px-4 py-3">Client / Project</th>
                  <th className="px-4 py-3">Engine &amp; SSL</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1f1f1f]">
                {filteredSites.map((site) => {
                  const isHttps = site.ssl || site.port === 443;
                  const liveUrl = `${isHttps ? 'https' : 'http'}://${site.domain}`;
                  return (
                    <tr
                      key={site.siteKey}
                      onClick={() => navigate(`/sites/${site.serverId}/${site.routeSiteId}`)}
                      className="hover:bg-slate-50 dark:hover:bg-[#111111] transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {site.domain}
                          </span>
                          <a
                            href={liveUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`Open ${liveUrl}`}
                            className="text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-[#666666] pl-5 mt-0.5 truncate max-w-xs">
                          {site.proxyPass ? `proxy → ${site.proxyPass}` : site.rootPath || '/var/www/html'}
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex flex-col items-start gap-1">
                          <ProviderBadge provider={site.provider} />
                          <span className="text-[10px] font-mono text-slate-500 dark:text-[#777777]">
                            {site.region}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/servers/${site.serverId}`);
                          }}
                          className="text-left hover:underline font-medium text-slate-900 dark:text-slate-200 cursor-pointer"
                        >
                          {site.serverName}
                        </button>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-[#777777]">
                          {site.publicIp}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-xs">
                        <div className="text-slate-800 dark:text-slate-200">{site.clientName}</div>
                        <div className="text-[11px] text-slate-500 dark:text-[#777777]">{site.projectName}</div>
                      </td>

                      <td className="px-4 py-3.5 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-900 dark:text-white">{site.serverEngine || 'Nginx'}</span>
                          <span className="text-slate-400">:{site.port || (isHttps ? 443 : 80)}</span>
                          {isHttps ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px]">
                              <Lock className="w-2.5 h-2.5" /> SSL
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1a1a] text-slate-500 text-[10px]">
                              <Unlock className="w-2.5 h-2.5" /> HTTP
                            </span>
                          )}
                        </div>
                        {site.phpVersion && (
                          <div className="text-[10px] text-slate-500 dark:text-[#777777] mt-0.5">{site.phpVersion}</div>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <Badge variant={site.status === 'Error' ? 'critical' : site.status === 'Suspended' ? 'warning' : 'healthy'} size="sm">
                          {site.status || 'Active'}{site.httpStatus ? ` · ${site.httpStatus}` : ''}
                        </Badge>
                      </td>

                      <td className="px-4 py-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => navigate(`/sites/${site.serverId}/${site.routeSiteId}`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 dark:bg-[#141414] border border-slate-200 dark:border-[#262626] hover:border-slate-400 dark:hover:border-[#444] text-[11px] font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                          >
                            <span>Details</span>
                            <ChevronRight className="w-3 h-3" />
                          </button>
                          {canManage && site._id && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(site)}
                              title={`Remove ${site.domain}`}
                              className="p-1.5 rounded bg-slate-100 dark:bg-[#141414] border border-slate-200 dark:border-[#262626] hover:bg-rose-50 dark:hover:bg-[#200808] hover:border-rose-300 dark:hover:border-rose-900/60 text-slate-400 hover:text-rose-500 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Site Modal */}
      <Modal isOpen={isAddOpen} onClose={() => !isSubmitting && setIsAddOpen(false)} title="Add Site to Server" maxWidth="max-w-lg">
        <form onSubmit={handleAddSite} className="space-y-4 text-xs">
          <div>
            <label className="block text-slate-500 dark:text-[#888888] mb-1">Host Server *</label>
            <select
              required
              value={form.serverId}
              onChange={(e) => setForm({ ...form, serverId: e.target.value })}
              className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono"
            >
              {servers.map((srv) => (
                <option key={srv._id} value={srv._id}>
                  {srv.name} · {srv.provider} ({srv.network?.publicIp || 'no IP'})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Domain / Hostname *</label>
              <input
                type="text"
                required
                placeholder="e.g. app.example.com"
                value={form.domain}
                onChange={(e) => setForm({ ...form, domain: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Server Engine</label>
              <select
                value={form.serverEngine}
                onChange={(e) => setForm({ ...form, serverEngine: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-slate-900 dark:text-white"
              >
                <option value="Nginx">Nginx</option>
                <option value="Apache">Apache</option>
                <option value="Caddy">Caddy</option>
                <option value="Node.js">Node.js</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Port</label>
              <input
                type="number"
                value={form.port}
                onChange={(e) => setForm({ ...form, port: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Runtime</label>
              <input
                type="text"
                placeholder="Node.js 20 LTS / Static SPA"
                value={form.phpVersion}
                onChange={(e) => setForm({ ...form, phpVersion: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Document Root</label>
              <input
                type="text"
                value={form.rootPath}
                onChange={(e) => setForm({ ...form, rootPath: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Proxy Pass (optional)</label>
              <input
                type="text"
                placeholder="http://127.0.0.1:3000"
                value={form.proxyPass}
                onChange={(e) => setForm({ ...form, proxyPass: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.ssl}
              onChange={(e) => setForm({ ...form, ssl: e.target.checked, port: e.target.checked ? 443 : 80 })}
            />
            SSL / HTTPS Enabled
          </label>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
            <Button variant="outline" onClick={() => setIsAddOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting} leftIcon={<Plus className="w-4 h-4" />}>
              Add Site
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Remove Site"
        confirmLabel="Remove Site"
        message={
          deleteTarget ? (
            <>
              Are you sure you want to remove <strong className="text-slate-900 dark:text-white font-mono">{deleteTarget.domain}</strong> from{' '}
              <strong>{deleteTarget.serverName}</strong> ({deleteTarget.provider})?
            </>
          ) : null
        }
        onConfirm={() => handleDeleteSite(deleteTarget)}
      />
    </div>
  );
};
