import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Building2,
  Plus,
  Server,
  FolderGit2,
  ShieldCheck,
  Search,
  ExternalLink,
  Mail,
  Trash2,
  Edit2,
} from 'lucide-react';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { ConfirmDeleteModal } from '../components/common/ConfirmDeleteModal';
import { ClientFormModal } from '../components/clients/ClientFormModal';
import { AddClientAdminModal } from '../components/clients/AddClientAdminModal';
import { LoadingSpinner, EmptyState } from '../components/common/LoadingSpinner';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';

export const ClientsPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isGlobalUser = ['Platform Admin', 'Auditor'].includes(user?.role);
  const entityLabel = isGlobalUser ? 'Client' : 'Workspace';
  const canCreateDelete = user?.role === 'Platform Admin';
  const canEdit = ['Platform Admin', 'Client Admin'].includes(user?.role);

  const [clients, setClients] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [adminSetupClient, setAdminSetupClient] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const { success, error: showError } = useToast();

  const fetchClients = async () => {
    try {
      const res = await api.get('/clients');
      if (res.data?.success) {
        setClients(res.data.data);
      }
    } catch (err) {
      showError('Failed to load client list');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchClients();
  }, []);

  const handleDeleteClient = async (client) => {
    if (!client?._id) return;
    try {
      const res = await api.delete(`/clients/${client._id}`);
      if (res.data?.success) {
        success(`Client '${client.name}' deleted successfully`);
        fetchClients();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to delete client');
    }
  };

  const filteredClients = clients.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.description?.toLowerCase().includes(search.toLowerCase()) ||
      c.contactEmail?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <Building2 className="w-6 h-6 text-slate-700 dark:text-white" />
            {isGlobalUser ? 'Client Management' : 'Workspace'}
          </h1>
          {!isGlobalUser && (
            <p className="text-xs text-slate-500 dark:text-[#888888] mt-1">
              Manage your isolated workspace, team roles, and server access.
            </p>
          )}
        </div>

        {canCreateDelete && (
          <Button variant="primary" size="sm" onClick={() => setIsCreateOpen(true)} leftIcon={<Plus className="w-4 h-4" />}>
            Add New Client
          </Button>
        )}
      </div>

      {/* Search and Filters */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 dark:text-[#666666] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={isGlobalUser ? 'Search clients by name, email or description...' : 'Search workspace...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors"
          />
        </div>
      </div>

      {/* Client / Workspace Cards */}
      {isLoading ? (
        <LoadingSpinner fullPage label={`Loading ${entityLabel.toLowerCase()} details...`} />
      ) : filteredClients.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={`No ${entityLabel.toLowerCase()}s found`}
          description={
            isGlobalUser
              ? 'Create your first client account to begin organizing projects and servers.'
              : 'No workspace is assigned to your account yet.'
          }
          actionLabel={canCreateDelete ? 'Add Client' : undefined}
          onAction={canCreateDelete ? () => setIsCreateOpen(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredClients.map((client) => (
            <Card
              key={client._id}
              hoverEffect
              onClick={() => navigate(`/clients/${client._id}`)}
              className="p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#888888]">{client.tier}</span>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{client.name}</h3>
                  </div>
                  <Badge variant={client.status === 'active' ? 'healthy' : 'neutral'}>
                    {client.status}
                  </Badge>
                </div>

                <p className="text-xs text-slate-600 dark:text-[#888888] mt-2.5 line-clamp-2 leading-relaxed">
                  {client.description || 'No description provided.'}
                </p>

                {client.contactEmail && (
                  <div className="flex items-center gap-2 mt-3 text-xs text-slate-500 dark:text-[#888888] font-mono">
                    <Mail className="w-3.5 h-3.5 text-slate-400 dark:text-[#666666]" />
                    <span>{client.contactEmail}</span>
                  </div>
                )}
              </div>

              <div className="mt-6 pt-4 border-t border-slate-200 dark:border-[#1f1f1f] flex items-center justify-between">
                <div className="flex items-center gap-4 text-xs font-mono">
                  <div className="flex items-center gap-1.5 text-slate-600 dark:text-[#888888]">
                    <FolderGit2 className="w-3.5 h-3.5 text-slate-400 dark:text-[#666666]" />
                    <span>{client.projectCount || 0} Projects</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-600 dark:text-[#888888]">
                    <Server className="w-3.5 h-3.5 text-slate-400 dark:text-[#666666]" />
                    <span>{client.serverCount || 0} Servers</span>
                  </div>
                </div>

                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setEditTarget(client)}
                      title={`Edit ${entityLabel}`}
                      className="p-1.5 rounded-md bg-slate-100 dark:bg-[#111111] border border-slate-200 dark:border-[#222222] hover:border-slate-400 dark:hover:border-[#444444] text-slate-500 dark:text-[#888888] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canCreateDelete && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(client)}
                      title="Delete Client"
                      className="p-1.5 rounded-md bg-slate-100 dark:bg-[#111111] border border-slate-200 dark:border-[#222222] hover:bg-rose-50 dark:hover:bg-[#200808] hover:border-rose-300 dark:hover:border-rose-900/60 text-slate-400 dark:text-[#666666] hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <Link
                    to={`/clients/${client._id}`}
                    className="text-xs text-slate-700 dark:text-slate-300 hover:text-black dark:hover:text-white font-medium flex items-center gap-1 ml-1 transition-colors"
                  >
                    {isGlobalUser ? 'View Scoped Tree' : 'Workspace Settings'} <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Create / Edit Client Modal */}
      <ClientFormModal
        isOpen={isCreateOpen || !!editTarget}
        client={editTarget}
        entityLabel={entityLabel}
        onClose={() => {
          setIsCreateOpen(false);
          setEditTarget(null);
        }}
        onSaved={(savedClient) => {
          fetchClients();
          if (!editTarget && savedClient?._id) {
            setAdminSetupClient(savedClient);
          }
        }}
      />

      <AddClientAdminModal
        isOpen={!!adminSetupClient}
        client={adminSetupClient}
        onClose={() => setAdminSetupClient(null)}
        onCreated={() => fetchClients()}
      />

      <ConfirmDeleteModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete Client Account"
        confirmLabel="Delete Client"
        message={
          deleteTarget ? (
            <>
              Are you sure you want to permanently delete client{' '}
              <strong className="text-slate-900 dark:text-white">{deleteTarget.name}</strong>?
              {(deleteTarget.serverCount || 0) > 0 && (
                <span className="block mt-2 text-amber-600 dark:text-amber-400 font-medium">
                  This client still has {deleteTarget.serverCount} server(s). Remove or reassign them before deleting.
                </span>
              )}
            </>
          ) : null
        }
        onConfirm={() => handleDeleteClient(deleteTarget)}
      />
    </div>
  );
};
