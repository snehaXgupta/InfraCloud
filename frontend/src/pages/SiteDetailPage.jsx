import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Globe,
  ExternalLink,
  Server as ServerIcon,
  Lock,
  Unlock,
  Cloud,
  FileCode,
  Copy,
  Check,
  Trash2,
} from 'lucide-react';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge, ProviderBadge, ServerStatusBadge } from '../components/common/Badge';
import { ConfirmDeleteModal } from '../components/common/ConfirmDeleteModal';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { copyToClipboardSafe } from '../services/clipboard';

export const SiteDetailPage = () => {
  const { serverId, siteId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { success, error: showError } = useToast();
  const canManage = ['Platform Admin', 'DevOps / Infrastructure', 'Project Admin', 'Client Admin'].includes(user?.role);

  const [server, setServer] = useState(null);
  const [site, setSite] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);

  const loadSiteDetails = async () => {
    try {
      const res = await api.get(`/servers/${serverId}`);
      if (res.data?.success) {
        const srv = res.data.data;
        setServer(srv);
        const sites = Array.isArray(srv.websites) ? srv.websites : [];
        const matched =
          sites.find((w) => w._id && String(w._id) === String(siteId)) ||
          sites[Number(siteId)] ||
          null;
        setSite(matched);
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to load site details');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadSiteDetails();
  }, [serverId, siteId]);

  const handleDeleteSite = async () => {
    if (!site?._id || !server?._id) return;
    try {
      const res = await api.delete(`/servers/${server._id}/websites/${site._id}`);
      if (res.data?.success) {
        success(`Site '${site.domain}' removed`);
        navigate('/sites');
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to remove site');
    }
  };

  if (isLoading) {
    return <LoadingSpinner fullPage label="Loading site details..." />;
  }

  if (!server || !site) {
    return (
      <div className="p-8 text-center space-y-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Site not found</h2>
        <Button onClick={() => navigate('/sites')}>Back to All Sites</Button>
      </div>
    );
  }

  const isHttps = site.ssl || site.port === 443;
  const liveUrl = `${isHttps ? 'https' : 'http'}://${site.domain}`;

  const vhostConfig =
    site.serverEngine === 'Apache'
      ? `<VirtualHost *:${site.port || (isHttps ? 443 : 80)}>
    ServerName ${site.domain}
    DocumentRoot ${site.rootPath || '/var/www/html'}
${site.ssl ? `    SSLEngine on
    SSLCertificateFile /etc/letsencrypt/live/${site.domain}/fullchain.pem
    SSLCertificateKeyFile /etc/letsencrypt/live/${site.domain}/privkey.pem` : ''}
${site.proxyPass ? `    ProxyPreserveHost On
    ProxyPass / ${site.proxyPass}/
    ProxyPassReverse / ${site.proxyPass}/` : `    <Directory ${site.rootPath || '/var/www/html'}>
        AllowOverride All
        Require all granted
    </Directory>`}
</VirtualHost>`
      : `server {
    listen ${site.port || (isHttps ? '443 ssl http2' : '80')};
    server_name ${site.domain};
    root ${site.rootPath || '/var/www/html'};
${site.ssl ? `    ssl_certificate /etc/letsencrypt/live/${site.domain}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${site.domain}/privkey.pem;` : ''}
${site.proxyPass ? `    location / {
        proxy_pass ${site.proxyPass};
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }` : `    location / {
        try_files $uri $uri/ /index.html;
    }`}
}`;

  const handleCopyConfig = async () => {
    const ok = await copyToClipboardSafe(vhostConfig);
    if (ok) {
      setCopied(true);
      success('VirtualHost config copied');
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate('/sites')}
          className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to All Sites</span>
        </button>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href={liveUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#141414] border border-slate-200 dark:border-[#222222] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-white transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Site</span>
          </a>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/servers/${server._id}`)}
            leftIcon={<ServerIcon className="w-3.5 h-3.5" />}
          >
            Open Host Server
          </Button>
          {canManage && site._id && (
            <Button
              variant="danger"
              size="sm"
              onClick={() => setIsDeleteOpen(true)}
              leftIcon={<Trash2 className="w-3.5 h-3.5" />}
            >
              Remove Site
            </Button>
          )}
        </div>
      </div>

      {/* Site Header Card */}
      <Card className="p-6">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <ProviderBadge provider={server.provider} />
              <span className="text-xs font-mono text-slate-500 dark:text-[#888888]">{server.region}</span>
              <Badge variant={site.status === 'Error' ? 'critical' : site.status === 'Suspended' ? 'warning' : 'healthy'} size="sm">
                {site.status || 'Active'}{site.httpStatus ? ` · ${site.httpStatus}` : ''}
              </Badge>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white font-mono flex items-center gap-2">
              <Globe className="w-5 h-5 text-slate-500" />
              <span>{site.domain}</span>
            </h1>
            <p className="text-xs font-mono text-slate-500 dark:text-[#888888]">{liveUrl}</p>
          </div>

          <div className="flex flex-col sm:items-end gap-1.5 text-xs font-mono text-slate-500 dark:text-[#888888]">
            <div>Client: <strong className="text-slate-900 dark:text-white">{server.clientId?.name || 'Workspace'}</strong></div>
            <div>Project: <strong className="text-slate-800 dark:text-slate-200">{server.projectId?.name || '—'}</strong></div>
            <div>Environment: <strong className="text-slate-800 dark:text-slate-200">{server.environmentId?.name || server.environmentId?.type || '—'}</strong></div>
          </div>
        </div>
      </Card>

      {/* Details Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Site Configuration */}
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-[#1f1f1f] pb-3">
            <Globe className="w-4 h-4 text-slate-500" />
            Site Configuration
          </h2>

          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Server Engine</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">{site.serverEngine || 'Nginx'}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Port &amp; Protocol</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1.5">
                {isHttps ? <Lock className="w-3.5 h-3.5 text-emerald-400" /> : <Unlock className="w-3.5 h-3.5 text-slate-400" />}
                <span>{site.port || (isHttps ? 443 : 80)} ({isHttps ? 'HTTPS' : 'HTTP'})</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">SSL Provider</div>
              <div className="text-slate-800 dark:text-slate-200 mt-0.5">{site.sslProvider || (isHttps ? "Let's Encrypt" : 'None')}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">SSL Expiry</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                {site.sslExpiry ? new Date(site.sslExpiry).toLocaleDateString() : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Runtime</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">{site.phpVersion || '—'}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Document Root</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5 break-all">{site.rootPath || '/var/www/html'}</div>
            </div>
            <div className="col-span-2">
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Proxy Upstream</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5 break-all">
                {site.proxyPass || 'None (Static / Direct Document Root)'}
              </div>
            </div>
          </div>
        </Card>

        {/* Associated Cloud & Host Server */}
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-[#1f1f1f] pb-3">
            <Cloud className="w-4 h-4 text-cyan-400" />
            Associated Cloud &amp; Host Server
          </h2>

          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Cloud Provider</div>
              <div className="mt-1"><ProviderBadge provider={server.provider} /></div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Region / Zone</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-white mt-1">{server.region || '—'}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Server Name</div>
              <button
                type="button"
                onClick={() => navigate(`/servers/${server._id}`)}
                className="font-semibold text-slate-900 dark:text-white hover:underline mt-0.5 text-left cursor-pointer"
              >
                {server.name}
              </button>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Server Health</div>
              <div className="mt-0.5"><ServerStatusBadge status={server.status} /></div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Public IP</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">{server.network?.publicIp || '—'}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Private IP</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">{server.network?.privateIp || '—'}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Instance / Specs</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                {server.instanceType || 'Custom'} · {server.compute?.vcpu ?? '—'} vCPU · {server.compute?.ramGb ?? '—'} GB
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888]">Web Engine Daemon</div>
              <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                {server.webServer?.type || site.serverEngine || 'Nginx'} ({server.webServer?.status || '—'})
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* VirtualHost Configuration Preview */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FileCode className="w-4 h-4 text-slate-500" />
            VirtualHost Configuration ({site.serverEngine || 'Nginx'})
          </h2>
          <Button size="xs" variant="outline" onClick={handleCopyConfig} leftIcon={copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}>
            {copied ? 'Copied' : 'Copy Config'}
          </Button>
        </div>
        <pre className="p-4 rounded-lg bg-slate-950 dark:bg-black border border-slate-800 dark:border-[#1f1f1f] text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
          {vhostConfig}
        </pre>
      </Card>

      <ConfirmDeleteModal
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        title="Remove Site"
        confirmLabel="Remove Site"
        message={
          <>
            Are you sure you want to remove <strong className="text-slate-900 dark:text-white font-mono">{site.domain}</strong> from{' '}
            <strong>{server.name}</strong> ({server.provider})?
          </>
        }
        onConfirm={handleDeleteSite}
      />
    </div>
  );
};
