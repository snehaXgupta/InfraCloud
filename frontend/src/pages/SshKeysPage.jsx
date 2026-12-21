import React, { useState, useEffect } from 'react';
import {
  KeyRound,
  Plus,
  Trash2,
  Copy,
  Link2,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { ConfirmDeleteModal } from '../components/common/ConfirmDeleteModal';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { LoadingSpinner, EmptyState } from '../components/common/LoadingSpinner';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { copyToClipboardSafe } from '../services/clipboard';

export const SshKeysPage = () => {
  const { user } = useAuth();
  const { success, error: showError } = useToast();
  const isSuperAdmin = ['Platform Admin', 'Auditor'].includes(user?.role) && !(user?.assignedClients?.length > 0);
  const canManage = !isSuperAdmin && ['Platform Admin', 'DevOps / Infrastructure', 'Project Admin', 'Client Admin'].includes(user?.role);

  const [keys, setKeys] = useState([]);
  const [clients, setClients] = useState([]);
  const [servers, setServers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [form, setForm] = useState({
    name: '',
    clientId: '',
    username: 'root',
    port: 22,
    generate: false,
    privateKey: '',
    publicKey: '',
    passphrase: '',
  });

  const [attachTargetKey, setAttachTargetKey] = useState(null);
  const [attachServerId, setAttachServerId] = useState('');
  const [attachUsername, setAttachUsername] = useState('root');
  const [attachPort, setAttachPort] = useState(22);
  const [deleteTargetKey, setDeleteTargetKey] = useState(null);

  const loadData = async () => {
    try {
      const [keysRes, clientsRes, serversRes] = await Promise.all([
        api.get('/ssh-keys'),
        api.get('/clients').catch(() => ({ data: { data: [] } })),
        api.get('/servers').catch(() => ({ data: { data: [] } })),
      ]);
      setKeys(keysRes.data?.data || []);
      const cList = clientsRes.data?.data || [];
      setClients(cList);
      setServers(serversRes.data?.data || []);
      if (cList.length > 0 && !form.clientId) {
        setForm((p) => ({ ...p, clientId: cList[0]._id }));
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to load SSH keys');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleKeyFilePick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setForm((prev) => ({
        ...prev,
        name: prev.name || file.name.replace(/\.[^/.]+$/, ''),
        privateKey: content,
        generate: false,
      }));
    };
    reader.readAsText(file);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const res = await api.post('/ssh-keys', form);
      if (res.data?.success) {
        success(`SSH key '${res.data.data.name}' stored in encrypted vault`);
        setIsCreateOpen(false);
        setForm({
          name: '',
          clientId: clients[0]?._id || '',
          username: 'root',
          port: 22,
          generate: false,
          privateKey: '',
          publicKey: '',
          passphrase: '',
        });
        loadData();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to save SSH key');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openAttachModal = (key) => {
    const sameClientServers = servers.filter(
      (s) => String(s.clientId?._id || s.clientId) === String(key.clientId?._id || key.clientId)
    );
    setAttachTargetKey(key);
    setAttachServerId(sameClientServers[0]?._id || '');
    setAttachUsername(key.username || 'root');
    setAttachPort(key.port || 22);
  };

  const handleAttach = async (e) => {
    e.preventDefault();
    if (!attachTargetKey || !attachServerId) return;
    setIsSubmitting(true);
    try {
      await api.post(`/ssh-keys/${attachTargetKey._id}/attach`, {
        serverId: attachServerId,
        username: attachUsername,
        port: Number(attachPort) || 22,
      });
      success('SSH key attached to server');
      setAttachTargetKey(null);
      loadData();
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to attach SSH key');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (key) => {
    try {
      await api.delete(`/ssh-keys/${key._id}`);
      success(`Deleted SSH key '${key.name}'`);
      loadData();
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to delete SSH key');
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <KeyRound className="w-6 h-6 text-slate-700 dark:text-white" />
            SSH Keys Vault
          </h1>
          <p className="text-xs text-slate-500 dark:text-[#888888] mt-1">
            Client-isolated AES-256-GCM encrypted SSH keys for passwordless Web Terminal access.
          </p>
        </div>

        {canManage && (
          <Button variant="primary" size="sm" onClick={() => setIsCreateOpen(true)} leftIcon={<Plus className="w-4 h-4" />}>
            Add / Generate SSH Key
          </Button>
        )}
      </div>

      {isSuperAdmin ? (
        <EmptyState
          icon={KeyRound}
          title="Client SSH Keys Are Private"
          description="SSH private keys belong exclusively to each client workspace and are hidden from SuperAdmin."
        />
      ) : isLoading ? (
        <LoadingSpinner fullPage label="Loading encrypted SSH keys..." />
      ) : keys.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title="No SSH keys stored yet"
          description="Import an existing private key (.pem / id_ed25519) or generate a new Ed25519 key pair for your servers."
          actionLabel={canManage ? 'Add SSH Key' : undefined}
          onAction={canManage ? () => setIsCreateOpen(true) : undefined}
        />
      ) : (
        <div className="space-y-3">
          {keys.map((k) => (
            <Card key={k._id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">{k.name}</span>
                  <Badge variant="healthy" size="sm">{k.algorithm}</Badge>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-[#888]">
                    {k.username}@{k.port}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-[#888]">
                    · Client: <strong className="text-slate-700 dark:text-slate-300">{k.clientId?.name || 'Workspace'}</strong>
                  </span>
                </div>

                <div className="text-[11px] font-mono text-slate-500 dark:text-[#777] truncate">
                  Fingerprint: {k.fingerprint}
                </div>

                <div className="flex items-center gap-2 flex-wrap text-[11px]">
                  <span className="inline-flex items-center gap-1 text-emerald-500 font-mono">
                    <ShieldCheck className="w-3.5 h-3.5" /> Encrypted at rest
                  </span>
                  {k.linkedServers?.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-mono">
                      <Server className="w-3 h-3" />
                      Linked: {k.linkedServers.map((s) => s.name).join(', ')}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                {k.publicKey && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={async () => {
                      await copyToClipboardSafe(k.publicKey);
                      success('Public key copied — add it to ~/.ssh/authorized_keys on your server');
                    }}
                    leftIcon={<Copy className="w-3 h-3" />}
                  >
                    Copy Public Key
                  </Button>
                )}
                {canManage && (
                  <>
                    <Button size="xs" variant="secondary" onClick={() => openAttachModal(k)} leftIcon={<Link2 className="w-3 h-3" />}>
                      Attach to Server
                    </Button>
                    <Button
                      size="xs"
                      variant="danger"
                      onClick={() => setDeleteTargetKey(k)}
                      leftIcon={<Trash2 className="w-3 h-3" />}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Create / Import SSH Key Modal */}
      <Modal isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="Add SSH Key to Encrypted Vault" maxWidth="max-w-lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Key Name *</label>
              <input
                type="text"
                required
                placeholder="prod-deploy-ed25519"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Client *</label>
              <select
                required
                value={form.clientId}
                onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {clients.map((c) => (
                  <option key={c._id} value={c._id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Default SSH User</label>
              <input
                type="text"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Default SSH Port</label>
              <input
                type="number"
                value={form.port}
                onChange={(e) => setForm({ ...form, port: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-[#0c0c0c] border border-slate-200 dark:border-[#222222] text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={form.generate}
              onChange={(e) => setForm({ ...form, generate: e.target.checked })}
            />
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            <span>Auto-generate a new Ed25519 key pair (instead of pasting an existing key)</span>
          </label>

          {!form.generate && (
            <>
              <div>
                <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Upload .pem / Private Key File (optional)</label>
                <input
                  type="file"
                  onChange={handleKeyFilePick}
                  className="w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:bg-slate-200 dark:file:bg-[#1f1f1f] file:text-slate-900 dark:file:text-white cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Private Key (PEM / OpenSSH) *</label>
                <textarea
                  rows={5}
                  required={!form.generate}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;...&#10;-----END OPENSSH PRIVATE KEY-----"
                  value={form.privateKey}
                  onChange={(e) => setForm({ ...form, privateKey: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Public Key (optional)</label>
                  <input
                    type="text"
                    placeholder="ssh-ed25519 AAAA..."
                    value={form.publicKey}
                    onChange={(e) => setForm({ ...form, publicKey: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Passphrase (if key is encrypted)</label>
                  <input
                    type="password"
                    placeholder="Optional passphrase"
                    value={form.passphrase}
                    onChange={(e) => setForm({ ...form, passphrase: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>
            </>
          )}

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
            <Button variant="outline" onClick={() => setIsCreateOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" isLoading={isSubmitting}>Save Encrypted Key</Button>
          </div>
        </form>
      </Modal>

      {/* Attach Key to Server Modal */}
      <Modal
        isOpen={!!attachTargetKey}
        onClose={() => setAttachTargetKey(null)}
        title={`Attach '${attachTargetKey?.name}' to Server`}
      >
        <form onSubmit={handleAttach} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">Target Server (same Client) *</label>
            <select
              required
              value={attachServerId}
              onChange={(e) => setAttachServerId(e.target.value)}
              className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              {servers
                .filter((s) => String(s.clientId?._id || s.clientId) === String(attachTargetKey?.clientId?._id || attachTargetKey?.clientId))
                .map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name} ({s.network?.publicIp || s.hostname})
                  </option>
                ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">SSH Username</label>
              <input
                type="text"
                value={attachUsername}
                onChange={(e) => setAttachUsername(e.target.value)}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888] mb-1">SSH Port</label>
              <input
                type="number"
                value={attachPort}
                onChange={(e) => setAttachPort(e.target.value)}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
            <Button variant="outline" onClick={() => setAttachTargetKey(null)}>Cancel</Button>
            <Button type="submit" isLoading={isSubmitting}>Attach Key</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        isOpen={!!deleteTargetKey}
        onClose={() => setDeleteTargetKey(null)}
        title="Delete SSH Key"
        confirmLabel="Delete SSH Key"
        message={
          deleteTargetKey ? (
            <>
              Are you sure you want to delete SSH key <strong className="text-slate-900 dark:text-white font-mono">{deleteTargetKey.name}</strong>? Any linked servers will stop using it.
            </>
          ) : null
        }
        onConfirm={() => handleDelete(deleteTargetKey)}
      />
    </div>
  );
};
