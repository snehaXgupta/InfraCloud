import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Plus, Save, Server, Shield, Database } from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { DEFAULT_ROLE_PERMS, MODULES_DEFINITION } from '../../pages/UsersPage';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

const WORKSPACE_ROLES = [
  {
    value: 'DevOps / Infrastructure',
    label: 'Server Manager (DevOps)',
    hint: 'Manage assigned servers, metrics, operations, restart & resize.',
  },
  {
    value: 'Project Admin',
    label: 'Project Manager',
    hint: 'Manage projects, assigned servers, operations & resize requests.',
  },
  {
    value: 'Client Admin',
    label: 'Workspace Admin',
    hint: 'Full workspace control: servers, spaces, employees, integrations & logs.',
  },
  {
    value: 'Client Viewer',
    label: 'Read-Only Viewer',
    hint: 'View live metrics and status of assigned servers only.',
  },
  {
    value: 'Billing / Finance',
    label: 'Billing / Finance',
    hint: 'View workspace costs and usage reports only.',
  },
];

const inputCls =
  'w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors';

export const ClientMemberModal = ({
  isOpen,
  clientId,
  workspaceLabel = 'Workspace',
  servers = [],
  spaces = [],
  member = null,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(member?._id);
  const { user: currentUser } = useAuth();
  const isGlobalAdmin = currentUser?.role === 'Platform Admin';
  const assignableModules = isGlobalAdmin
    ? MODULES_DEFINITION
    : MODULES_DEFINITION.filter((m) => m.key !== 'settings');
  const { success, error: showError } = useToast();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState('DevOps / Infrastructure');
  const [status, setStatus] = useState('active');
  const [assignedServers, setAssignedServers] = useState([]);
  const [assignedSpaces, setAssignedSpaces] = useState([]);
  const [customPermissions, setCustomPermissions] = useState({ ...DEFAULT_ROLE_PERMS['DevOps / Infrastructure'] });
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setShowPassword(false);
    if (member) {
      setName(member.name || '');
      setEmail(member.email || '');
      setPassword('');
      setRole(member.role || 'DevOps / Infrastructure');
      setStatus(member.status || 'active');
      setAssignedServers((member.assignedServers || []).map(String));
      setAssignedSpaces((member.assignedSpaces || []).map(String));
      setCustomPermissions({
        ...(DEFAULT_ROLE_PERMS[member.role] || DEFAULT_ROLE_PERMS['Client Viewer']),
        ...(member.effectivePermissions || member.customPermissions || {}),
      });
    } else {
      setName('');
      setEmail('');
      setPassword('');
      setRole('DevOps / Infrastructure');
      setStatus('active');
      setAssignedServers([]);
      setAssignedSpaces([]);
      setCustomPermissions({ ...DEFAULT_ROLE_PERMS['DevOps / Infrastructure'] });
    }
  }, [isOpen, member]);

  const handleRoleChange = (nextRole) => {
    setRole(nextRole);
    setCustomPermissions({ ...(DEFAULT_ROLE_PERMS[nextRole] || DEFAULT_ROLE_PERMS['Client Viewer']) });
  };

  const toggleServer = (srvId) => {
    const sid = String(srvId);
    setAssignedServers((prev) => (prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid]));
  };

  const toggleSpace = (spId) => {
    const bid = String(spId);
    setAssignedSpaces((prev) => (prev.includes(bid) ? prev.filter((x) => x !== bid) : [...prev, bid]));
  };

  const toggleModule = (modKey) => {
    setCustomPermissions((prev) => ({ ...prev, [modKey]: !prev[modKey] }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const payload = {
          role,
          status,
          assignedClients: member.assignedClients?.length ? member.assignedClients : [clientId],
          assignedServers,
          assignedSpaces,
          customPermissions,
          ...(password.trim() ? { password: password.trim() } : {}),
        };
        const res = await api.put(`/users/${member._id}/role`, payload);
        if (res.data?.success) {
          success(`Updated role & server access for ${member.name}`);
          onSaved?.(res.data.data);
          onClose?.();
        }
      } else {
        const res = await api.post('/users', {
          name: name.trim(),
          email: email.trim(),
          password,
          role,
          assignedClients: [clientId],
          assignedServers,
          assignedSpaces,
          customPermissions,
        });
        if (res.data?.success) {
          success(`Created employee '${name.trim()}' (${role})`);
          onSaved?.(res.data.data);
          onClose?.();
        }
      }
    } catch (err) {
      showError(err.response?.data?.error || `Failed to ${isEdit ? 'update' : 'add'} member`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedRoleInfo = WORKSPACE_ROLES.find((r) => r.value === role);

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !isSubmitting && onClose?.()}
      title={isEdit ? `Edit Access: ${member?.name}` : `Add Employee / Role to ${workspaceLabel}`}
      subtitle={isEdit ? member?.email : 'Employee logs in with their email & password and sees only their assigned servers.'}
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {!isEdit && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Employee Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Rahul Sharma"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Login Email ID *</label>
              <input
                type="email"
                required
                placeholder="rahul@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-slate-500 dark:text-[#888888] mb-1">Initial Password *</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  placeholder="Min 8 chars, upper + lower + number + symbol"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${inputCls} pr-9 font-mono`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className={isEdit ? '' : 'sm:col-span-2'}>
            <label className="block text-slate-500 dark:text-[#888888] mb-1">Role *</label>
            <select value={role} onChange={(e) => handleRoleChange(e.target.value)} className={inputCls}>
              {WORKSPACE_ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            {selectedRoleInfo && (
              <p className="text-[11px] text-slate-500 dark:text-[#777777] mt-1">{selectedRoleInfo.hint}</p>
            )}
          </div>

          {isEdit && (
            <>
              <div>
                <label className="block text-slate-500 dark:text-[#888888] mb-1">Account Status</label>
                <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                  <option value="pending">Pending</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-slate-500 dark:text-[#888888] mb-1">Set New Password (optional)</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Leave blank to keep existing password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${inputCls} pr-9 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Associated Servers Picker */}
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#090909] border border-slate-200 dark:border-[#1e1e1e] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#888] flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5" />
              Associated Servers ({assignedServers.length === 0 ? `All ${servers.length}` : `${assignedServers.length} selected`})
            </span>
            {assignedServers.length > 0 && (
              <button
                type="button"
                onClick={() => setAssignedServers([])}
                className="text-[10px] font-mono text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Allow all servers
              </button>
            )}
          </div>

          {servers.length === 0 ? (
            <p className="text-[11px] text-slate-500">No servers in this {workspaceLabel.toLowerCase()} yet.</p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                {servers.map((srv) => (
                  <label key={srv._id} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={assignedServers.includes(String(srv._id))}
                      onChange={() => toggleServer(srv._id)}
                    />
                    <span className="truncate font-mono">{srv.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-[10px] text-slate-500 dark:text-[#777777]">
                {assignedServers.length === 0
                  ? `Leave unchecked to allow access to all servers in this ${workspaceLabel.toLowerCase()}.`
                  : `Employee will ONLY see & manage the ${assignedServers.length} selected server(s) upon login.`}
              </p>
            </>
          )}
        </div>

        {/* Associated Storage Spaces Picker */}
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#090909] border border-slate-200 dark:border-[#1e1e1e] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#888] flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5" />
              Storage Space Access ({assignedSpaces.length === 0 ? `All ${spaces.length}` : `${assignedSpaces.length} selected`})
            </span>
            {assignedSpaces.length > 0 && (
              <button
                type="button"
                onClick={() => setAssignedSpaces([])}
                className="text-[10px] font-mono text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Allow all spaces
              </button>
            )}
          </div>
          {spaces.length === 0 ? (
            <p className="text-[11px] text-slate-500">No storage buckets in this {workspaceLabel.toLowerCase()} yet.</p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto">
                {spaces.map((b) => (
                  <label key={b._id} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={assignedSpaces.includes(String(b._id))}
                      onChange={() => toggleSpace(b._id)}
                    />
                    <span className="truncate font-mono">{b.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-[10px] text-slate-500 dark:text-[#777777]">
                {assignedSpaces.length === 0
                  ? `Leave unchecked for all storage buckets in this ${workspaceLabel.toLowerCase()}.`
                  : `Restricted to ${assignedSpaces.length} storage bucket(s) only.`}
              </p>
            </>
          )}
        </div>

        {/* Module Access Overrides */}
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#090909] border border-slate-200 dark:border-[#1e1e1e] space-y-2">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#888] flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5" />
            Module Permissions
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {assignableModules.map((m) => (
              <label key={m.key} className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(customPermissions[m.key])}
                  onChange={() => toggleModule(m.key)}
                />
                <span>{m.short}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSubmitting} leftIcon={isEdit ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}>
            {isEdit ? 'Save Access' : 'Create Employee'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
