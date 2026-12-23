import React, { useEffect, useState } from 'react';
import api from '../services/api';
import {
  Settings,
  Shield,
  Key,
  Database,
  Bell,
  Sliders,
  CheckCircle2,
  Server,
  TerminalSquare,
  Lock,
  Sun,
  Moon,
  Laptop,
  Check,
  Palette,
  Type,
  RotateCcw,
  Workflow,
  AlertTriangle,
  DollarSign,
  FileSpreadsheet,
  Users,
  LayoutGrid,
  Table,
  Minus,
  CheckCheck,
  Eye,
  EyeOff,
  LogOut,
  UserCheck,
} from 'lucide-react';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';

// Mirrors backend/src/services/thresholdAlerts.js RULES and HEARTBEAT_GRACE_SECONDS
const ALERT_RULES = [
  { metric: 'CPU', warning: '> 85% for 10 min', critical: '> 95% for 10 min' },
  { metric: 'Memory', warning: '> 85% for 10 min', critical: '> 95% for 5 min' },
  { metric: 'Disk', warning: '> 80%', critical: '> 90%' },
  { metric: 'Heartbeat', warning: '—', critical: 'none for 3 min' },
];

const MUTE_OPTIONS = [
  { label: 'Mute for 1 hour', minutes: 60 },
  { label: 'Mute for 8 hours', minutes: 480 },
  { label: 'Mute until I turn it on', minutes: null },
];

// Platform-wide switch: while muted, alerts are still recorded but no email is sent.
const AlertEmailCard = ({ canManage }) => {
  const { success, error: showError } = useToast();
  const [mute, setMute] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .get('/settings/notifications')
      .then((res) => setMute(res.data.data.emailMute))
      .catch(() => setMute(null));

  useEffect(() => {
    load();
  }, []);

  const update = async (body, message) => {
    setBusy(true);
    try {
      const res = await api.put('/settings/notifications', body);
      setMute(res.data.data.emailMute);
      success(message);
    } catch (err) {
      showError(err.response?.data?.error || 'Could not change alert emails');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-6 space-y-3 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">Alert Emails</h3>
        {mute && (
          <span
            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${
              mute.muted
                ? 'bg-amber-50 dark:bg-[#2a1d0b] border-amber-300 dark:border-amber-600/40 text-amber-700 dark:text-amber-400'
                : 'bg-emerald-50 dark:bg-[#0e241b] border-emerald-300 dark:border-emerald-600/40 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {mute.muted ? 'MUTED' : 'ON'}
          </span>
        )}
      </div>
      <p className="text-xs text-slate-500 dark:text-[#888888]">
        {mute?.muted
          ? mute.until
            ? `No alert emails until ${new Date(mute.until).toLocaleString()}. Alerts are still recorded on the Alerts page.`
            : 'No alert emails until someone turns them back on. Alerts are still recorded on the Alerts page.'
          : 'Alert and recovery emails are being sent. Muting stops emails only — alerts are still recorded. To silence a single server, edit it and set its status to Maintenance.'}
      </p>
      {canManage ? (
        <div className="flex items-center gap-2 flex-wrap">
          {mute?.muted ? (
            <Button size="sm" disabled={busy} onClick={() => update({ muted: false }, 'Alert emails turned back on')}>
              Turn emails back on
            </Button>
          ) : (
            MUTE_OPTIONS.map((o) => (
              <Button
                key={o.label}
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => update(o.minutes ? { muted: true, minutes: o.minutes } : { muted: true }, `Alert emails: ${o.label.toLowerCase()}`)}
              >
                {o.label}
              </Button>
            ))
          )}
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 dark:text-[#888888]">Only a Platform Admin can change this.</p>
      )}
    </div>
  );
};

const ToggleSwitch = ({ checked, onChange, disabled, size = 'md' }) => {
  const isSm = size === 'sm';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex shrink-0 cursor-pointer rounded-full transition-colors duration-200 ease-in-out focus:outline-none ${
        isSm ? 'h-4 w-7' : 'h-5 w-9'
      } ${disabled ? 'opacity-40 cursor-not-allowed' : ''} ${
        checked
          ? 'bg-emerald-500 shadow-sm shadow-emerald-500/30'
          : 'bg-slate-200 dark:bg-[#1a1a1a] border border-slate-300 dark:border-[#333]'
      }`}
    >
      <span
        className={`pointer-events-none inline-block transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
          isSm
            ? (checked ? 'h-3 w-3 translate-x-3.5 translate-y-0.5' : 'h-3 w-3 translate-x-0.5 translate-y-0.5')
            : (checked ? 'h-4 w-4 translate-x-4 translate-y-0.5' : 'h-4 w-4 translate-x-0.5 translate-y-0.5')
        }`}
      />
    </button>
  );
};

const RBAC_MODULES = [
  {
    key: 'servers',
    label: 'Droplets / Nodes',
    short: 'Servers',
    icon: Server,
    color: 'emerald',
    badge: 'Compute',
    desc: 'Live telemetry, filesystem storage, hardware metrics & node health',
  },
  {
    key: 'terminal',
    label: 'Web Terminal',
    short: 'Terminal',
    icon: TerminalSquare,
    color: 'emerald',
    badge: 'Console',
    desc: 'Interactive remote shell session with bidirectional terminal streaming',
  },
  {
    key: 'operations',
    label: 'Operations & Runbooks',
    short: 'Operations',
    icon: Workflow,
    color: 'purple',
    badge: 'Automation',
    desc: 'Pre-flight playbooks, catalog scripts, and system maintenance jobs',
  },
  {
    key: 'alerts',
    label: 'Alerts & Incidents',
    short: 'Alerts',
    icon: AlertTriangle,
    color: 'amber',
    badge: 'Monitoring',
    desc: 'CPU/Memory/Disk anomaly detection, thresholds & recovery notifications',
  },
  {
    key: 'costs',
    label: 'Costs & Billing',
    short: 'Costs',
    icon: DollarSign,
    color: 'rose',
    badge: 'Finances',
    desc: 'Monthly cloud spend forecasts, resource expenditure & billing breakdowns',
  },
  {
    key: 'auditLogs',
    label: 'Audit Trail',
    short: 'Audit',
    icon: FileSpreadsheet,
    color: 'indigo',
    badge: 'Compliance',
    desc: 'Immutable, tamper-evident security audit events and operator compliance trail',
  },
  {
    key: 'users',
    label: 'User Directory',
    short: 'Users',
    icon: Users,
    color: 'cyan',
    badge: 'Governance',
    desc: 'Operator lifecycle governance, RBAC role assignment & client scopes',
  },
  {
    key: 'settings',
    label: 'Platform Settings',
    short: 'Settings',
    icon: Settings,
    color: 'slate',
    badge: 'System',
    desc: 'Global alert policies, notification mute controls & interface configuration',
  },
];

const ROLES_ORDER = [
  'Platform Admin',
  'DevOps / Infrastructure',
  'Project Admin',
  'Client Admin',
  'Client Viewer',
  'Auditor',
  'Billing / Finance',
];

const ROLES_META = {
  'Platform Admin': {
    scope: 'Global Scope',
    color: 'border-slate-300 dark:border-white/20 text-slate-900 dark:text-white bg-slate-100 dark:bg-white/10',
    desc: 'Unrestricted control plane governance, security policies, and user lifecycle.',
  },
  'DevOps / Infrastructure': {
    scope: 'Assigned Clients',
    color: 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10',
    desc: 'Full server provisioning, operation execution, metric diagnostics, and alert remediation.',
  },
  'Project Admin': {
    scope: 'Assigned Clients',
    color: 'border-purple-500/40 text-purple-400 bg-purple-500/10',
    desc: 'Manage environments, deployment gates, and scoped servers within assigned projects.',
  },
  'Client Admin': {
    scope: 'Single Client Scope',
    color: 'border-cyan-500/40 text-cyan-400 bg-cyan-500/10',
    desc: 'Manage projects, view billing SLAs, and assign stakeholder permissions.',
  },
  'Client Viewer': {
    scope: 'Read-Only Scoped',
    color: 'border-slate-600 text-slate-300 bg-slate-800',
    desc: 'Read-only telemetry insights, server uptime inspection, and public health visibility.',
  },
  'Auditor': {
    scope: 'Compliance Scope',
    color: 'border-amber-500/40 text-amber-400 bg-amber-500/10',
    desc: 'Full immutable compliance trail, security event logs, and operational governance inspection.',
  },
  'Billing / Finance': {
    scope: 'Financial Scope',
    color: 'border-rose-500/40 text-rose-400 bg-rose-500/10',
    desc: 'Cost and usage visibility for assigned clients. No operational execution.',
  },
};

const DEFAULT_ROLE_PERMS = {
  'Platform Admin': { servers: true, terminal: true, operations: true, alerts: true, costs: true, auditLogs: true, users: true, settings: true },
  'DevOps / Infrastructure': { servers: true, terminal: true, operations: true, alerts: true, costs: false, auditLogs: true, users: false, settings: false },
  'Project Admin': { servers: true, terminal: false, operations: true, alerts: true, costs: false, auditLogs: false, users: false, settings: false },
  'Client Admin': { servers: true, terminal: true, operations: false, alerts: true, costs: true, auditLogs: true, users: true, settings: false },
  'Client Viewer': { servers: true, terminal: false, operations: false, alerts: true, costs: false, auditLogs: false, users: false, settings: false },
  'Auditor': { servers: true, terminal: false, operations: false, alerts: false, costs: true, auditLogs: true, users: false, settings: false },
  'Billing / Finance': { servers: false, terminal: false, operations: false, alerts: false, costs: true, auditLogs: false, users: false, settings: false },
};

const RolePermissionsMatrixCard = ({ canManage }) => {
  const { success, error: showError } = useToast();
  const [matrix, setMatrix] = useState(DEFAULT_ROLE_PERMS);
  const [initialMatrix, setInitialMatrix] = useState(DEFAULT_ROLE_PERMS);
  const [selectedRole, setSelectedRole] = useState('DevOps / Infrastructure');
  const [viewMode, setViewMode] = useState('studio'); // 'studio' | 'matrix'
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchMatrix = async () => {
    try {
      const res = await api.get('/settings/roles');
      if (res.data?.success && res.data.data) {
        setMatrix(res.data.data);
        setInitialMatrix(JSON.parse(JSON.stringify(res.data.data)));
      }
    } catch (err) {
      console.error('Failed to load role matrix:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMatrix();
  }, []);

  const hasChanges = JSON.stringify(matrix) !== JSON.stringify(initialMatrix);

  const handleToggle = (role, modKey) => {
    if (!canManage) return;
    setMatrix((prev) => ({
      ...prev,
      [role]: {
        ...prev[role],
        [modKey]: !prev[role]?.[modKey],
      },
    }));
  };

  const handleBulkRole = (role, grantAll) => {
    if (!canManage) return;
    setMatrix((prev) => {
      const updated = {};
      RBAC_MODULES.forEach((m) => {
        updated[m.key] = grantAll;
      });
      return {
        ...prev,
        [role]: updated,
      };
    });
  };

  const handleResetRole = (role) => {
    if (!canManage) return;
    setMatrix((prev) => ({
      ...prev,
      [role]: { ...DEFAULT_ROLE_PERMS[role] },
    }));
  };

  const handleSave = async () => {
    if (!canManage) return;
    setSaving(true);
    try {
      const res = await api.put('/settings/roles', { matrix });
      if (res.data?.success) {
        setInitialMatrix(JSON.parse(JSON.stringify(res.data.data)));
        setMatrix(res.data.data);
        success('Role permissions saved successfully');
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to update role permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleResetAllToDefaults = () => {
    if (!canManage) return;
    setMatrix(JSON.parse(JSON.stringify(DEFAULT_ROLE_PERMS)));
  };

  const getActiveCount = (role) => {
    const rolePerms = matrix[role] || DEFAULT_ROLE_PERMS[role] || {};
    return Object.values(rolePerms).filter(Boolean).length;
  };

  const activeRolePerms = matrix[selectedRole] || DEFAULT_ROLE_PERMS[selectedRole] || {};
  const activeRoleCount = getActiveCount(selectedRole);

  return (
    <div className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-6 space-y-5 shadow-sm">
      {/* Header with Title, View Mode Switch, and Save Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 dark:border-[#1f1f1f] pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#161616] border border-slate-200 dark:border-[#262626] flex items-center justify-center text-slate-900 dark:text-white">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Role-Based Access Control (RBAC)
                </h3>
                <span
                  className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${
                    canManage
                      ? 'bg-emerald-50 dark:bg-[#0e241b] border-emerald-300 dark:border-emerald-600/40 text-emerald-700 dark:text-emerald-400'
                      : 'bg-slate-100 dark:bg-[#111111] border-slate-200 dark:border-[#222222] text-slate-500'
                  }`}
                >
                  {canManage ? 'CONFIGURABLE' : 'READ-ONLY'}
                </span>
                {hasChanges && (
                  <span className="px-2 py-0.5 rounded border text-[10px] font-mono font-semibold bg-amber-500/10 border-amber-500/30 text-amber-500 animate-pulse">
                    UNSAVED EDITS
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-[#888888] mt-0.5">
                Default module policies for platform roles. Custom individual overrides in user access take precedence.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 self-start lg:self-auto flex-wrap">
          {/* Segmented View Mode Switch: Policy Studio vs Comparison Matrix */}
          <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-[#141414] border border-slate-200 dark:border-[#242424]">
            <button
              type="button"
              onClick={() => setViewMode('studio')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-all ${
                viewMode === 'studio'
                  ? 'bg-white dark:bg-[#202020] text-slate-900 dark:text-white shadow-sm font-semibold'
                  : 'text-slate-500 dark:text-[#888888] hover:text-black dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Policy Studio</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-all ${
                viewMode === 'matrix'
                  ? 'bg-white dark:bg-[#202020] text-slate-900 dark:text-white shadow-sm font-semibold'
                  : 'text-slate-500 dark:text-[#888888] hover:text-black dark:hover:text-white'
              }`}
            >
              <Table className="w-3.5 h-3.5" />
              <span>Comparison Matrix</span>
            </button>
          </div>

          {canManage && (
            <div className="flex items-center gap-2">
              {hasChanges && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={handleResetAllToDefaults}
                  disabled={saving}
                  leftIcon={<RotateCcw className="w-3 h-3" />}
                >
                  Reset Defaults
                </Button>
              )}
              <Button
                size="xs"
                variant={hasChanges ? 'primary' : 'secondary'}
                disabled={!hasChanges || saving}
                isLoading={saving}
                onClick={handleSave}
                leftIcon={<CheckCheck className="w-3.5 h-3.5" />}
              >
                {hasChanges ? 'Save Changes' : 'Saved'}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* VIEW 1: POLICY STUDIO (Role Selector Tabs + Clean Module Feature Cards with Micro-Switches) */}
      {viewMode === 'studio' && (
        <div className="space-y-3.5">
          {/* Horizontal Role Selector Bar - Fills the entire bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121212] border border-slate-200 dark:border-[#202020] w-full">
            {ROLES_ORDER.map((role) => {
              const isSelected = selectedRole === role;
              return (
                <button
                  key={role}
                  type="button"
                  onClick={() => setSelectedRole(role)}
                  title={role}
                  className={`w-full py-2 px-1.5 rounded-lg text-xs font-medium transition-all text-center truncate cursor-pointer ${
                    isSelected
                      ? 'bg-white dark:bg-[#222222] text-slate-900 dark:text-white shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-[#888888] hover:text-black dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/[0.04]'
                  }`}
                >
                  {role}
                </button>
              );
            })}
          </div>

          {/* Active Role Quick Info & Actions Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0c0c0c] border border-slate-200 dark:border-[#1a1a1a]">
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="font-bold text-slate-900 dark:text-white">{selectedRole}</span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${ROLES_META[selectedRole]?.color}`}>
                {ROLES_META[selectedRole]?.scope}
              </span>
              <span className="text-slate-400 dark:text-[#666] hidden md:inline">•</span>
              <span className="text-slate-500 dark:text-[#888] text-[11px] truncate max-w-md">
                {ROLES_META[selectedRole]?.desc}
              </span>
            </div>

            {canManage && (
              <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => handleBulkRole(selectedRole, true)}
                  className="text-slate-500 hover:text-emerald-500 dark:text-[#888] dark:hover:text-emerald-400 transition-colors cursor-pointer"
                >
                  Grant all
                </button>
                <span className="text-slate-300 dark:text-[#333]">|</span>
                <button
                  type="button"
                  onClick={() => handleBulkRole(selectedRole, false)}
                  className="text-slate-500 hover:text-rose-500 dark:text-[#888] dark:hover:text-rose-400 transition-colors cursor-pointer"
                >
                  Revoke all
                </button>
                <span className="text-slate-300 dark:text-[#333]">|</span>
                <button
                  type="button"
                  onClick={() => handleResetRole(selectedRole)}
                  className="text-slate-500 hover:text-black dark:text-[#888] dark:hover:text-white transition-colors cursor-pointer"
                  title="Reset role to default"
                >
                  Reset
                </button>
              </div>
            )}
          </div>

          {/* 8 Compact Module Feature Tiles (Streamlined, Clear & Less Bulky) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {RBAC_MODULES.map((m) => {
              const isEnabled = !!activeRolePerms[m.key];
              const Icon = m.icon;
              return (
                <div
                  key={m.key}
                  onClick={() => {
                    if (canManage) handleToggle(selectedRole, m.key);
                  }}
                  className={`p-3 rounded-xl border transition-all select-none ${
                    canManage ? 'cursor-pointer' : ''
                  } ${
                    isEnabled
                      ? 'bg-slate-50 dark:bg-[#0e0e0e] border-slate-300 dark:border-white/15 hover:border-slate-400 dark:hover:border-white/25 shadow-xs'
                      : 'bg-white dark:bg-[#070707] border-slate-200 dark:border-[#191919] opacity-75 hover:opacity-100 hover:border-slate-300 dark:hover:border-[#2a2a2a]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 border transition-colors ${
                          isEnabled
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 dark:text-emerald-400'
                            : 'bg-slate-100 dark:bg-[#141414] border-slate-200 dark:border-[#222222] text-slate-400 dark:text-zinc-600'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {m.label}
                      </span>
                    </div>

                    <ToggleSwitch
                      checked={isEnabled}
                      disabled={!canManage}
                      size="sm"
                      onChange={() => handleToggle(selectedRole, m.key)}
                    />
                  </div>

                  <p className="text-[11px] text-slate-500 dark:text-[#888888] leading-snug line-clamp-2">
                    {m.desc}
                  </p>

                  <div className="mt-2 pt-2 border-t border-slate-100 dark:border-[#171717] flex items-center justify-between text-[10px] font-mono">
                    <span className="text-slate-400 dark:text-[#666]">{m.badge}</span>
                    {isEnabled ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                        <Check className="w-3 h-3 stroke-[2.5]" />
                        Allowed
                      </span>
                    ) : (
                      <span className="text-slate-400 dark:text-zinc-600">Restricted</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW 2: COMPARISON MATRIX (Refined High-Density Table - No Chunky Blocks) */}
      {viewMode === 'matrix' && (
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#1f1f1f]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-[#070707] text-[10px] uppercase font-mono text-slate-500 dark:text-[#888888] border-b border-slate-200 dark:border-[#1f1f1f]">
                <tr>
                  <th className="text-left font-semibold p-3.5 pl-4 min-w-[200px]">
                    Platform Role Policy
                  </th>
                  {RBAC_MODULES.map((m) => {
                    const Icon = m.icon;
                    return (
                      <th key={m.key} className="text-center font-medium p-3 whitespace-nowrap min-w-[96px]">
                        <div className="flex items-center justify-center gap-1.5 text-slate-700 dark:text-slate-200 font-sans font-semibold">
                          <Icon className="w-3.5 h-3.5 opacity-80" />
                          <span>{m.short}</span>
                        </div>
                        <div className="text-[9px] text-slate-400 font-mono normal-case tracking-normal">
                          {m.badge}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1a1a1a] font-sans">
                {ROLES_ORDER.map((role) => {
                  const perms = matrix[role] || DEFAULT_ROLE_PERMS[role];
                  const count = getActiveCount(role);
                  const meta = ROLES_META[role];
                  return (
                    <tr
                      key={role}
                      className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors group"
                    >
                      <td className="p-3 pl-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white text-xs">{role}</span>
                          <span className={`px-1.5 py-0.2 rounded text-[9px] font-mono border ${meta.color}`}>
                            {meta.scope}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 dark:text-[#666] mt-0.5">
                          {count} of {RBAC_MODULES.length} modules active
                        </div>
                      </td>

                      {RBAC_MODULES.map((m) => {
                        const isChecked = !!perms?.[m.key];
                        return (
                          <td key={m.key} className="p-2.5 text-center">
                            {canManage ? (
                              <button
                                type="button"
                                onClick={() => handleToggle(role, m.key)}
                                className={`inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono transition-all cursor-pointer ${
                                  isChecked
                                    ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-semibold'
                                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.03] dark:hover:bg-white/[0.08] text-slate-400 dark:text-zinc-500 border border-slate-200 dark:border-white/5'
                                }`}
                                title={`Click to toggle ${m.label} for ${role}`}
                              >
                                {isChecked ? (
                                  <>
                                    <Check className="w-3 h-3 stroke-[2.5]" />
                                    <span>Allow</span>
                                  </>
                                ) : (
                                  <>
                                    <Minus className="w-3 h-3" />
                                    <span>Deny</span>
                                  </>
                                )}
                              </button>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono ${
                                  isChecked
                                    ? 'text-emerald-500 font-semibold'
                                    : 'text-slate-400 dark:text-zinc-600'
                                }`}
                              >
                                {isChecked ? 'Allow' : 'Deny'}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#777] px-1 pt-1 font-mono">
            <span>Click any cell to toggle permissions for that role.</span>
            <span>All updates take effect control-plane wide upon save.</span>
          </div>
        </div>
      )}
    </div>
  );
};

const PREFS_KEY = 'infracloud_prefs';

const readPrefs = () => {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {};
  } catch {
    return {};
  }
};

const AccountSecuritySection = () => {
  const { user, updateUserProfile, refreshSessionToken } = useAuth();
  const { success, error: showError } = useToast();

  const [displayName, setDisplayName] = useState(user?.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState({ current: false, next: false, confirm: false });
  const [savingProfile, setSavingProfile] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [prefs, setPrefs] = useState(() => ({
    defaultServerView: 'grid',
    defaultTimeRange: '24h',
    ...readPrefs(),
  }));

  useEffect(() => {
    setDisplayName(user?.name || '');
  }, [user?.name]);

  const handleSaveAccount = async (e) => {
    e.preventDefault();
    const wantsPassword = Boolean(newPassword || confirmPassword || currentPassword);
    if (wantsPassword) {
      if (!currentPassword) return showError('Please enter your current password');
      if (newPassword.length < 8) return showError('New password must be at least 8 characters');
      if (newPassword !== confirmPassword) return showError('New password and confirmation do not match');
    }

    setSavingProfile(true);
    try {
      const payload = { name: displayName.trim() };
      if (wantsPassword) {
        payload.currentPassword = currentPassword;
        payload.password = newPassword;
      }
      const res = await api.put('/auth/profile', payload);
      if (res.data?.success) {
        updateUserProfile(res.data.user);
        if (res.data.token) refreshSessionToken(res.data.token);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        success(wantsPassword ? 'Profile & password updated cleanly' : 'Profile updated');
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to update account settings');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLogoutAllDevices = async () => {
    setRevokingSessions(true);
    try {
      const res = await api.post('/auth/logout-all');
      if (res.data?.success) {
        if (res.data.token) refreshSessionToken(res.data.token);
        success('Signed out all other active devices');
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Could not revoke other sessions');
    } finally {
      setRevokingSessions(false);
    }
  };

  const updatePref = (key, value, label) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    success(label);
  };

  const inputCls =
    'w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors';

  const hasUpper = /[A-Z]/.test(newPassword);
  const hasLower = /[a-z]/.test(newPassword);
  const hasNumSym = /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(newPassword);
  const hasLen = newPassword.length >= 8;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <form
        onSubmit={handleSaveAccount}
        className="lg:col-span-2 rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-6 space-y-4 shadow-sm"
      >
        <div className="border-b border-slate-100 dark:border-[#1f1f1f] pb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-slate-700 dark:text-white" />
              My Profile &amp; Change Password
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#888888] mt-0.5">
              Update your display name or change your login password (works with any internal/dummy email).
            </p>
          </div>
          <Badge variant="neutral" size="sm">{user?.role}</Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-500 dark:text-[#888888] mb-1">Display Name</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-[#888888] mb-1">Login Email</label>
            <input type="text" disabled value={user?.email || ''} className={`${inputCls} font-mono opacity-60 cursor-not-allowed`} />
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-[#1f1f1f] space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Current Password</label>
              <div className="relative">
                <input
                  type={showPwd.current ? 'text' : 'password'}
                  placeholder="Required to change password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={`${inputCls} pr-9 font-mono`}
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((p) => ({ ...p, current: !p.current }))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  {showPwd.current ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">New Password</label>
              <div className="relative">
                <input
                  type={showPwd.next ? 'text' : 'password'}
                  placeholder="Min 8 chars"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={`${inputCls} pr-9 font-mono`}
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((p) => ({ ...p, next: !p.next }))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  {showPwd.next ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Confirm New Password</label>
              <div className="relative">
                <input
                  type={showPwd.confirm ? 'text' : 'password'}
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className={`${inputCls} pr-9 font-mono`}
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((p) => ({ ...p, confirm: !p.confirm }))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  {showPwd.confirm ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {newPassword && (
            <div className="flex flex-wrap gap-3 text-[11px] font-mono">
              <span className={hasLen ? 'text-emerald-500' : 'text-slate-400'}>• 8+ chars</span>
              <span className={hasUpper ? 'text-emerald-500' : 'text-slate-400'}>• Uppercase</span>
              <span className={hasLower ? 'text-emerald-500' : 'text-slate-400'}>• Lowercase</span>
              <span className={hasNumSym ? 'text-emerald-500' : 'text-slate-400'}>• Number or symbol</span>
            </div>
          )}
        </div>

        <div className="flex justify-end pt-2">
          <Button type="submit" size="sm" isLoading={savingProfile} leftIcon={<UserCheck className="w-3.5 h-3.5" />}>
            Save Profile &amp; Password
          </Button>
        </div>
      </form>

      {/* Active Sessions & Personal Workspace Preferences */}
      <div className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-6 space-y-5 shadow-sm">
        <div className="border-b border-slate-100 dark:border-[#1f1f1f] pb-3">
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Sliders className="w-4 h-4 text-slate-700 dark:text-white" />
            Workspace Preferences
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#888888] mt-0.5">
            Personal UI defaults and active session security.
          </p>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-500 dark:text-[#888888] mb-1">Default Droplets Layout</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'grid', label: 'Cards' },
                { id: 'table', label: 'Table' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updatePref('defaultServerView', opt.id, `Default Droplets view set to ${opt.label}`)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                    prefs.defaultServerView === opt.id
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-black border-slate-900 dark:border-white'
                      : 'bg-slate-50 dark:bg-black text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#222222]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-slate-500 dark:text-[#888888] mb-1">Default Telemetry Range</label>
            <select
              value={prefs.defaultTimeRange}
              onChange={(e) => updatePref('defaultTimeRange', e.target.value, `Default chart range set to ${e.target.value}`)}
              className={inputCls}
            >
              <option value="5m">Last 5 minutes</option>
              <option value="15m">Last 15 minutes</option>
              <option value="1h">Last 1 hour</option>
              <option value="6h">Last 6 hours</option>
              <option value="24h">Last 24 hours</option>
            </select>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-[#1f1f1f] space-y-2">
          <p className="text-[11px] text-slate-500 dark:text-[#888888]">
            Signed in elsewhere? Revoke every older login token while keeping this device active.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={revokingSessions}
            onClick={handleLogoutAllDevices}
            leftIcon={<LogOut className="w-3.5 h-3.5" />}
            className="w-full justify-center"
          >
            Sign Out All Other Devices
          </Button>
        </div>
      </div>
    </div>
  );
};

const AlertRulesEditorCard = ({ userRole }) => {
  const { success, error: showError } = useToast();
  const canEditGlobal = ['Platform Admin', 'DevOps / Infrastructure'].includes(userRole);
  const canEditProject = ['Platform Admin', 'DevOps / Infrastructure', 'Project Admin', 'Client Admin'].includes(userRole);

  const [projectId, setProjectId] = useState('');
  const [projects, setProjects] = useState([]);
  const [rule, setRule] = useState(null);
  const [hasOverride, setHasOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  const loadRules = (pid = projectId) =>
    api
      .get(`/settings/alert-rules${pid ? `?projectId=${pid}` : ''}`)
      .then((res) => {
        const d = res.data?.data;
        if (d) {
          setRule(d.rule);
          setProjects(d.projects || []);
          setHasOverride(Boolean(d.rule?.hasOverride));
        }
      })
      .catch(() => {});

  useEffect(() => {
    loadRules(projectId);
  }, [projectId]);

  const canSaveSelected = projectId ? canEditProject : canEditGlobal;

  const saveRules = async (e) => {
    e.preventDefault();
    if (!canSaveSelected || !rule) return;
    setSaving(true);
    try {
      const res = await api.put('/settings/alert-rules', {
        ...(projectId ? { projectId } : {}),
        cpuWarning: Number(rule.cpuWarning),
        cpuCritical: Number(rule.cpuCritical),
        memoryWarning: Number(rule.memoryWarning),
        memoryCritical: Number(rule.memoryCritical),
        diskWarning: Number(rule.diskWarning),
        diskCritical: Number(rule.diskCritical),
        heartbeatGraceSeconds: Number(rule.heartbeatGraceSeconds),
        storageWarningPct: Number(rule.storageWarningPct),
        storageCriticalPct: Number(rule.storageCriticalPct),
        websiteLatencyMs: Number(rule.websiteLatencyMs),
        sslExpiryWarningDays: Number(rule.sslExpiryWarningDays),
        sslExpiryCriticalDays: Number(rule.sslExpiryCriticalDays),
        websiteHttpChecksEnabled: Boolean(rule.websiteHttpChecksEnabled),
        costSpikePercent: Number(rule.costSpikePercent),
        costMonthlyLimit: Number(rule.costMonthlyLimit || 0),
      });
      if (res.data?.success) {
        success(res.data.message || 'Alert rules saved');
        loadRules(projectId);
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Could not save alert rules');
    } finally {
      setSaving(false);
    }
  };

  const resetProjectOverride = async () => {
    if (!projectId) return;
    setSaving(true);
    try {
      const res = await api.put('/settings/alert-rules', { projectId, resetToGlobal: true });
      if (res.data?.success) {
        success(res.data.message || 'Reset to global defaults');
        loadRules(projectId);
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to reset project rule');
    } finally {
      setSaving(false);
    }
  };

  const runChecksNow = async () => {
    setChecking(true);
    try {
      const res = await api.post('/alerts/check-now');
      if (res.data?.success) {
        const d = res.data.data;
        success(`Extended checks complete (${d.buckets} buckets, ${d.httpChecksRun} domains checked)`);
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Could not run checks');
    } finally {
      setChecking(false);
    }
  };

  const numCls =
    'w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-slate-400 dark:focus:border-white disabled:opacity-60';

  return (
    <form onSubmit={saveRules} className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-6 space-y-4 shadow-sm">
      <div className="border-b border-slate-100 dark:border-[#1f1f1f] pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-slate-700 dark:text-white" />
            Alert Rules &amp; Thresholds
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#888888] mt-0.5">
            Configure global or per-project rules for compute, storage buckets, website HTTP/SSL checks, and cost spikes.
          </p>
        </div>

        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
        >
          <option value="">Global Defaults (All Servers)</option>
          {projects.map((p) => (
            <option key={p._id} value={p._id}>
              Project: {p.name}
            </option>
          ))}
        </select>
      </div>

      {!rule ? (
        <div className="text-xs text-slate-500 py-4">Loading alert rules...</div>
      ) : (
        <>
          {projectId && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-[#888888]">
              {hasOverride ? 'Custom project override active.' : 'Inheriting global defaults — saving creates a custom override for this project.'}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">CPU Warn %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.cpuWarning} onChange={(e) => setRule({ ...rule, cpuWarning: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">CPU Crit %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.cpuCritical} onChange={(e) => setRule({ ...rule, cpuCritical: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Mem Warn %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.memoryWarning} onChange={(e) => setRule({ ...rule, memoryWarning: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Mem Crit %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.memoryCritical} onChange={(e) => setRule({ ...rule, memoryCritical: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Disk Warn %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.diskWarning} onChange={(e) => setRule({ ...rule, diskWarning: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Disk Crit %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.diskCritical} onChange={(e) => setRule({ ...rule, diskCritical: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Storage Warn %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.storageWarningPct} onChange={(e) => setRule({ ...rule, storageWarningPct: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Storage Crit %</span>
              <input type="number" min={1} max={100} disabled={!canSaveSelected} value={rule.storageCriticalPct} onChange={(e) => setRule({ ...rule, storageCriticalPct: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">HTTP Latency (ms)</span>
              <input type="number" min={100} max={30000} disabled={!canSaveSelected} value={rule.websiteLatencyMs} onChange={(e) => setRule({ ...rule, websiteLatencyMs: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">SSL Warn (days)</span>
              <input type="number" min={1} max={90} disabled={!canSaveSelected} value={rule.sslExpiryWarningDays} onChange={(e) => setRule({ ...rule, sslExpiryWarningDays: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Cost Spike (+%)</span>
              <input type="number" min={5} max={500} disabled={!canSaveSelected} value={rule.costSpikePercent} onChange={(e) => setRule({ ...rule, costSpikePercent: e.target.value })} className={numCls} />
            </label>
            <label>
              <span className="block text-[11px] text-slate-500 mb-1">Monthly Cap ($)</span>
              <input type="number" min={0} disabled={!canSaveSelected} value={rule.costMonthlyLimit} onChange={(e) => setRule({ ...rule, costMonthlyLimit: e.target.value })} placeholder="0 = off" className={numCls} />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              disabled={!canSaveSelected}
              checked={Boolean(rule.websiteHttpChecksEnabled)}
              onChange={(e) => setRule({ ...rule, websiteHttpChecksEnabled: e.target.checked })}
            />
            <span>Run periodic HTTP uptime, HTTP 500 &amp; latency probes on hosted websites</span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#1f1f1f]">
            <div className="flex items-center gap-2">
              {canEditProject && (
                <Button type="button" size="xs" variant="outline" isLoading={checking} onClick={runChecksNow}>
                  Run Extended Checks Now
                </Button>
              )}
              {projectId && hasOverride && canSaveSelected && (
                <Button type="button" size="xs" variant="outline" disabled={saving} onClick={resetProjectOverride}>
                  Reset to Global
                </Button>
              )}
            </div>
            {canSaveSelected ? (
              <Button type="submit" size="sm" isLoading={saving}>
                Save Alert Rules
              </Button>
            ) : (
              <span className="text-[11px] text-slate-500">Read-only (select a Project or ask Platform Admin)</span>
            )}
          </div>
        </>
      )}
    </form>
  );
};

export const SettingsPage = () => {
  const { user } = useAuth();
  const { theme, setTheme, isDark } = useTheme();
  const { success } = useToast();
  const isPlatformAdmin = user?.role === 'Platform Admin';
  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
          <Settings className="w-6 h-6 text-slate-700 dark:text-white" />
          {isPlatformAdmin ? 'Account & Platform Settings' : 'Account Settings & Preferences'}
        </h1>
      </div>

      {/* 0. MY PROFILE, PASSWORD & PREFERENCES (Everyone) */}
      <AccountSecuritySection />

      {/* 1. APPEARANCE & THEME SECTION */}
      <div className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-6 space-y-4 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#1f1f1f] pb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Palette className="w-4 h-4 text-slate-700 dark:text-white" />
              Interface Theme &amp; Typography
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#888888] mt-0.5">
              Select your visual preference. Active font is <strong className="text-slate-800 dark:text-slate-200">Plus Jakarta Sans</strong> + <strong className="text-slate-800 dark:text-slate-200">JetBrains Mono</strong>.
            </p>
          </div>

          <span className="text-xs font-mono px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#111111] border border-slate-200 dark:border-[#222222] text-slate-700 dark:text-slate-300">
            Active: <strong className="text-slate-900 dark:text-white uppercase">{theme}</strong>
          </span>
        </div>

        {/* 3 Visual Theme Selector Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
          {/* Dark Mode Card */}
          <div
            onClick={() => {
              setTheme('dark');
              success('Dark mode activated');
            }}
            className={`p-4 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
              theme === 'dark'
                ? 'bg-slate-100 dark:bg-[#111111] border-black dark:border-white shadow-md ring-1 ring-black/20 dark:ring-white/30'
                : 'bg-slate-50 dark:bg-[#050505] border-slate-200 dark:border-[#1f1f1f] hover:border-slate-400 dark:hover:border-slate-600'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-[#1a1a1a] border border-slate-300 dark:border-[#2a2a2a] flex items-center justify-center text-amber-500 dark:text-amber-400">
                    <Moon className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-bold text-slate-900 dark:text-white">Dark Theme</span>
                </div>
                {theme === 'dark' && (
                  <div className="w-5 h-5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-black flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </div>
                )}
              </div>

              {/* Mini Preview Mockup */}
              <div className="p-2.5 rounded-lg bg-[#000000] border border-[#222222] space-y-1.5 pointer-events-none">
                <div className="flex items-center justify-between">
                  <span className="w-12 h-2 rounded bg-[#333333]"></span>
                  <span className="w-6 h-2 rounded bg-emerald-500"></span>
                </div>
                <div className="w-full h-3 rounded bg-[#0a0a0a] border border-[#222222]"></div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-[#888888] leading-normal">
                Vercel Geist-inspired monochrome pitch black with high-contrast hairline borders.
              </p>
            </div>
          </div>

          {/* Light Mode Card */}
          <div
            onClick={() => {
              setTheme('light');
              success('Light mode activated');
            }}
            className={`p-4 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
              theme === 'light'
                ? 'bg-slate-100 dark:bg-[#111111] border-black dark:border-white shadow-md ring-1 ring-black/20 dark:ring-white/30'
                : 'bg-slate-50 dark:bg-[#050505] border-slate-200 dark:border-[#1f1f1f] hover:border-slate-400 dark:hover:border-slate-600'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-600">
                    <Sun className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-bold text-slate-900 dark:text-white">Light Theme</span>
                </div>
                {theme === 'light' && (
                  <div className="w-5 h-5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-black flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </div>
                )}
              </div>

              {/* Mini Preview Mockup */}
              <div className="p-2.5 rounded-lg bg-white border border-slate-200 space-y-1.5 pointer-events-none shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="w-12 h-2 rounded bg-slate-300"></span>
                  <span className="w-6 h-2 rounded bg-emerald-500"></span>
                </div>
                <div className="w-full h-3 rounded bg-slate-50 border border-slate-200"></div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-[#888888] leading-normal">
                Clean daylight interface with crisp typography and subtle slate borders.
              </p>
            </div>
          </div>

          {/* System Mode Card */}
          <div
            onClick={() => {
              setTheme('system');
              success('System theme preference enabled');
            }}
            className={`p-4 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
              theme === 'system'
                ? 'bg-slate-100 dark:bg-[#111111] border-black dark:border-white shadow-md ring-1 ring-black/20 dark:ring-white/30'
                : 'bg-slate-50 dark:bg-[#050505] border-slate-200 dark:border-[#1f1f1f] hover:border-slate-400 dark:hover:border-slate-600'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-[#1a1a1a] border border-slate-300 dark:border-[#2a2a2a] flex items-center justify-center text-slate-700 dark:text-slate-300">
                    <Laptop className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-bold text-slate-900 dark:text-white">System Preference</span>
                </div>
                {theme === 'system' && (
                  <div className="w-5 h-5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-black flex items-center justify-center">
                    <Check className="w-3 h-3" />
                  </div>
                )}
              </div>

              {/* Mini Preview Mockup */}
              <div className="p-2.5 rounded-lg bg-gradient-to-r from-white to-[#000000] border border-slate-300 dark:border-[#222222] space-y-1.5 pointer-events-none">
                <div className="flex items-center justify-between">
                  <span className="w-12 h-2 rounded bg-slate-400"></span>
                  <span className="w-6 h-2 rounded bg-slate-500"></span>
                </div>
                <div className="w-full h-3 rounded bg-slate-200/50 dark:bg-[#111111]/50 border border-slate-300 dark:border-[#222222]"></div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-[#888888] leading-normal">
                Automatically match your operating system light / dark mode setting.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 2. ROLE PERMISSIONS MATRIX (RBAC) — Platform Admin only */}
      {user?.role === 'Platform Admin' && <RolePermissionsMatrixCard canManage />}

      {/* 3. THRESHOLDS & SPECIFICATIONS GRID */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left 2 Cols: Thresholds */}
        <div className="md:col-span-2 space-y-6">
          {isPlatformAdmin && <AlertEmailCard canManage />}
          <AlertRulesEditorCard userRole={user?.role} />
        </div>

        {/* Right 1 Col: Session & Specs */}
        <div className="space-y-6">
          <div className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Operator Session</h3>
            <div className="space-y-2 text-xs">
              <div className="text-slate-500 dark:text-[#888888]">
                User: <strong className="text-slate-900 dark:text-white">{user?.name}</strong>
              </div>
              <div className="text-slate-500 dark:text-[#888888] font-mono">
                {user?.email}
              </div>
              <div className="text-slate-500 dark:text-[#888888]">
                Role: <Badge variant="neutral" size="sm">{user?.role}</Badge>
              </div>
              <div className="text-slate-500 dark:text-[#888888]">
                Status: <Badge variant="healthy" size="sm">{user?.status}</Badge>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#1f1f1f] p-5 space-y-3 font-mono text-xs shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white font-sans">Platform Specifications</h3>
            <div className="flex justify-between text-slate-500 dark:text-[#888888] border-b border-slate-100 dark:border-[#1f1f1f] pb-1.5">
              <span>Typography:</span>
              <span className="text-slate-900 dark:text-slate-200 font-sans font-medium">Plus Jakarta Sans</span>
            </div>
            <div className="flex justify-between text-slate-500 dark:text-[#888888] border-b border-slate-100 dark:border-[#1f1f1f] pb-1.5">
              <span>Mono Font:</span>
              <span className="text-slate-900 dark:text-slate-200">JetBrains Mono</span>
            </div>
            <div className="flex justify-between text-slate-500 dark:text-[#888888] border-b border-slate-100 dark:border-[#1f1f1f] pb-1.5">
              <span>Architecture:</span>
              <span className="text-slate-900 dark:text-slate-200 font-sans font-medium">Phase 1 Control Plane</span>
            </div>
            <div className="flex justify-between text-slate-500 dark:text-[#888888] border-b border-slate-100 dark:border-[#1f1f1f] pb-1.5">
              <span>Security:</span>
              <strong className="text-emerald-600 dark:text-emerald-400 font-sans">Enforced (Catalog Only)</strong>
            </div>
            <div className="flex justify-between text-slate-500 dark:text-[#888888]">
              <span>Audit Trail:</span>
              <strong className="text-slate-900 dark:text-white font-sans">100% Immutable</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
