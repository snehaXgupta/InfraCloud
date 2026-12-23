import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Building2,
  FolderGit2,
  Server,
  Plus,
  ArrowLeft,
  Mail,
  Shield,
  Layers,
  ArrowRight,
  ExternalLink,
  Edit2,
  Trash2,
  Users,
} from 'lucide-react';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge, ServerStatusBadge, ProviderBadge } from '../components/common/Badge';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import { Modal } from '../components/common/Modal';
import { ConfirmDeleteModal } from '../components/common/ConfirmDeleteModal';
import { ClientFormModal } from '../components/clients/ClientFormModal';
import { ClientMemberModal } from '../components/clients/ClientMemberModal';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';

export const ClientDetailPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isGlobalUser = ['Platform Admin', 'Auditor'].includes(user?.role);
  const entityLabel = isGlobalUser ? 'Client' : 'Workspace';
  const canDelete = user?.role === 'Platform Admin';
  const canEdit = ['Platform Admin', 'Client Admin'].includes(user?.role);

  const [client, setClient] = useState(null);
  const [members, setMembers] = useState([]);
  const [clientSpaces, setClientSpaces] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAddProjectOpen, setIsAddProjectOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [memberDeleteTarget, setMemberDeleteTarget] = useState(null);
  const [memberModalState, setMemberModalState] = useState({ open: false, member: null });
  const [projectForm, setProjectForm] = useState({
    name: '',
    description: '',
    repositoryUrl: '',
    techStack: 'Node.js, PostgreSQL, Docker',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { success, error: showError } = useToast();

  const fetchClientDetails = async () => {
    try {
      const res = await api.get(`/clients/${id}`);
      if (res.data?.success) {
        setClient(res.data.data);
      }
    } catch (err) {
      showError('Failed to load client details');
    } finally {
      setIsLoading(false);
    }
  };

  const fetchMembers = async () => {
    if (!canEdit) return;
    try {
      const [usersRes, spacesRes] = await Promise.all([
        api.get(`/users?clientId=${id}`),
        api.get(`/spaces?clientId=${id}`).catch(() => ({ data: { data: [] } })),
      ]);
      if (usersRes.data?.success) {
        setMembers(usersRes.data.data || []);
      }
      setClientSpaces(spacesRes.data?.data || []);
    } catch (_) {
      setMembers([]);
    }
  };

  useEffect(() => {
    fetchClientDetails();
    fetchMembers();
  }, [id, canEdit]);

  const handleCreateProject = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const res = await api.post('/projects', {
        ...projectForm,
        clientId: id,
      });
      if (res.data?.success) {
        success(`Project '${projectForm.name}' created!`);
        setIsAddProjectOpen(false);
        setProjectForm({ name: '', description: '', repositoryUrl: '', techStack: 'Node.js, PostgreSQL, Docker' });
        fetchClientDetails();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to create project');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteClient = async () => {
    if (!client?._id) return;
    try {
      const res = await api.delete(`/clients/${client._id}`);
      if (res.data?.success) {
        success(`Client '${client.name}' deleted successfully`);
        navigate('/clients');
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to delete client');
    }
  };

  const handleDeleteMember = async (member) => {
    if (!member?._id) return;
    try {
      const res = await api.delete(`/users/${member._id}`);
      if (res.data?.success) {
        success(`Employee '${member.name}' removed`);
        fetchMembers();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to delete employee');
    }
  };

  if (isLoading && !client) {
    return <LoadingSpinner fullPage label={`Loading ${entityLabel.toLowerCase()} hierarchy...`} />;
  }

  if (!client) {
    return (
      <div className="p-8 text-center">
        <h2 className="text-lg font-bold text-white">{entityLabel} not found</h2>
        <Button className="mt-4" onClick={() => navigate('/clients')}>
          Back to {isGlobalUser ? 'Clients' : 'Workspace'}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={() => navigate(isGlobalUser || (user?.assignedClients?.length || 0) > 1 ? '/clients' : '/dashboard')}
          className="flex items-center gap-2 text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isGlobalUser ? 'Back to All Clients' : (user?.assignedClients?.length || 0) > 1 ? 'Back to Workspaces' : 'Back to Dashboard'}</span>
        </button>

        <div className="flex items-center gap-2 flex-wrap">
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsEditOpen(true)}
              leftIcon={<Edit2 className="w-3.5 h-3.5" />}
            >
              Edit {entityLabel}
            </Button>
          )}
          {canDelete && (
            <Button
              variant="danger"
              size="sm"
              onClick={() => setIsDeleteOpen(true)}
              leftIcon={<Trash2 className="w-3.5 h-3.5" />}
            >
              Delete Client
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsAddProjectOpen(true)}
            leftIcon={<Plus className="w-4 h-4" />}
          >
            Add Project to {entityLabel}
          </Button>
        </div>
      </div>

      {/* Overview Header Card */}
      <Card className="p-6">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-[#888888]">
                {client.tier} {entityLabel}
              </span>
              <Badge variant={client.status === 'active' ? 'healthy' : 'neutral'}>{client.status}</Badge>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{client.name}</h1>
            <p className="text-xs text-slate-600 dark:text-[#888888] mt-2 max-w-2xl leading-relaxed">{client.description}</p>
          </div>

          <div className="flex flex-col sm:items-end gap-1.5 text-xs text-slate-500 dark:text-[#888888] font-mono">
            <div>SLA: <strong className="text-slate-900 dark:text-white">{client.sla}</strong></div>
            {client.contactEmail && <div>Contact: <strong className="text-slate-700 dark:text-slate-300">{client.contactEmail}</strong></div>}
            {client.billingReference && <div>Ref: <span className="text-slate-400 dark:text-slate-500">{client.billingReference}</span></div>}
          </div>
        </div>
      </Card>

      {/* Projects under this Client */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FolderGit2 className="w-4 h-4 text-slate-700 dark:text-white" />
            Scoped Projects ({client.projects?.length || 0})
          </h3>
        </div>

        {client.projects?.length === 0 ? (
          <div className="p-8 text-center border border-dashed border-slate-200 dark:border-[#1f1f1f] rounded-xl bg-slate-50 dark:bg-[#0a0a0a] text-xs text-slate-500 dark:text-[#888888]">
            No projects registered under this client yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {client.projects.map((proj) => (
              <Card
                key={proj._id}
                hoverEffect
                onClick={() => navigate(`/projects/${proj._id}`)}
                className="p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">{proj.name}</h4>
                    <Badge variant="healthy" size="sm">Active</Badge>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-[#888888] mt-1.5">{proj.description || 'No description'}</p>

                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {proj.techStack?.map((t) => (
                      <span key={t} className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#141414] text-[10px] font-mono text-slate-600 dark:text-[#888888] border border-slate-200 dark:border-[#222222]">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200 dark:border-[#1f1f1f] flex items-center justify-between text-xs text-slate-600 dark:text-[#888888] hover:text-black dark:hover:text-white transition-colors">
                  <span>View Project &amp; Environments</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Servers under this Client */}
      <div className="space-y-4">
        <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Server className="w-4 h-4 text-slate-700 dark:text-white" />
          Associated Server Fleet ({client.servers?.length || 0})
        </h3>

        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
              <thead className="bg-slate-50 dark:bg-[#050505] text-[11px] uppercase font-mono text-slate-500 dark:text-[#888888] border-b border-slate-200 dark:border-[#1f1f1f]">
                <tr>
                  <th className="px-4 py-3">Server</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Project</th>
                  <th className="px-4 py-3">Environment</th>
                  <th className="px-4 py-3">IP Address</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1f1f1f] font-mono">
                {client.servers?.map((server) => (
                  <tr
                    key={server._id}
                    className="hover:bg-slate-50 dark:hover:bg-[#111111] transition-colors cursor-pointer"
                    onClick={() => navigate(`/servers/${server._id}`)}
                  >
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{server.name}</td>
                    <td className="px-4 py-3">
                      <ServerStatusBadge status={server.status} />
                    </td>
                    <td className="px-4 py-3">
                      <ProviderBadge provider={server.provider} />
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-600 dark:text-slate-300">{server.projectId?.name || 'Project'}</td>
                    <td className="px-4 py-3 font-sans text-slate-500 dark:text-slate-400">{server.environmentId?.name || 'Env'}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{server.network?.publicIp}</td>
                    <td className="px-4 py-3 text-right text-slate-600 dark:text-[#888888] hover:text-black dark:hover:text-white">
                      View Node &rarr;
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Team, Roles & Server Access (Workspace Settings) */}
      {canEdit && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-700 dark:text-white" />
                {entityLabel} Settings · Team, Roles &amp; Server Access ({members.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-[#888888] mt-0.5">
                Add employees, assign roles, and restrict which servers each login ID can see and manage.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setMemberModalState({ open: true, member: null })}
              leftIcon={<Plus className="w-4 h-4" />}
            >
              Add Employee / Role
            </Button>
          </div>

          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-[#050505] text-[11px] uppercase font-mono text-slate-500 dark:text-[#888888] border-b border-slate-200 dark:border-[#1f1f1f]">
                  <tr>
                    <th className="px-4 py-3">Employee &amp; Login ID</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Associated Servers</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1f1f1f]">
                  {members.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-500 dark:text-[#888888]">
                        No employees assigned yet. Click &ldquo;Add Employee / Role&rdquo; to create a scoped login.
                      </td>
                    </tr>
                  ) : (
                    members.map((m) => {
                      const serverIds = (m.assignedServers || []).map(String);
                      const scopedNames = (client.servers || [])
                        .filter((s) => serverIds.includes(String(s._id)))
                        .map((s) => s.name);
                      return (
                        <tr key={m._id} className="hover:bg-slate-50 dark:hover:bg-[#111111]">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{m.name}</div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-[#777777]">{m.email}</div>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="info" size="sm">{m.role}</Badge>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px]">
                            {serverIds.length === 0 ? (
                              <span className="text-slate-600 dark:text-slate-300">All {client.servers?.length || 0} {entityLabel.toLowerCase()} servers</span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {scopedNames.map((nm) => (
                                  <span
                                    key={nm}
                                    className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#141414] border border-slate-200 dark:border-[#262626] text-slate-800 dark:text-slate-200"
                                  >
                                    {nm}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={m.status === 'active' ? 'healthy' : 'critical'} size="sm">
                              {m.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => setMemberModalState({ open: true, member: m })}
                                leftIcon={<Edit2 className="w-3 h-3" />}
                              >
                                Edit Access
                              </Button>
                              {String(m._id) !== String(user?._id) && (
                                <Button
                                  size="xs"
                                  variant="danger"
                                  onClick={() => setMemberDeleteTarget(m)}
                                  leftIcon={<Trash2 className="w-3 h-3" />}
                                  title={`Delete ${m.name}`}
                                >
                                  Delete
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* Add Project Modal */}
      <Modal isOpen={isAddProjectOpen} onClose={() => setIsAddProjectOpen(false)} title={`Add Project to ${client.name}`}>
        <form onSubmit={handleCreateProject} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Project Name *</label>
            <input
              type="text"
              required
              placeholder="e.g. Auth Microservice"
              value={projectForm.name}
              onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })}
              className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Repository URL</label>
            <input
              type="text"
              placeholder="https://github.com/org/repo"
              value={projectForm.repositoryUrl}
              onChange={(e) => setProjectForm({ ...projectForm, repositoryUrl: e.target.value })}
              className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Tech Stack (comma separated)</label>
            <input
              type="text"
              value={projectForm.techStack}
              onChange={(e) => setProjectForm({ ...projectForm, techStack: e.target.value })}
              className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Project Description</label>
            <textarea
              rows={3}
              value={projectForm.description}
              onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })}
              className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors"
            />
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
            <Button variant="outline" onClick={() => setIsAddProjectOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting} leftIcon={<Plus className="w-4 h-4" />}>
              Create Project
            </Button>
          </div>
        </form>
      </Modal>

      <ClientFormModal
        isOpen={isEditOpen}
        client={client}
        entityLabel={entityLabel}
        onClose={() => setIsEditOpen(false)}
        onSaved={() => fetchClientDetails()}
      />

      <ClientMemberModal
        isOpen={memberModalState.open}
        clientId={client._id}
        workspaceLabel={entityLabel}
        servers={client.servers || []}
        spaces={clientSpaces}
        member={memberModalState.member}
        onClose={() => setMemberModalState({ open: false, member: null })}
        onSaved={() => fetchMembers()}
      />

      <ConfirmDeleteModal
        isOpen={!!memberDeleteTarget}
        onClose={() => setMemberDeleteTarget(null)}
        title="Remove Workspace User"
        confirmLabel="Delete User"
        message={
          memberDeleteTarget ? (
            <>
              Are you sure you want to delete{' '}
              <strong className="text-slate-900 dark:text-white">{memberDeleteTarget.name}</strong> ({memberDeleteTarget.email})?
            </>
          ) : null
        }
        onConfirm={() => handleDeleteMember(memberDeleteTarget)}
      />

      <ConfirmDeleteModal
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        title="Delete Client Account"
        confirmLabel="Delete Client"
        message={
          <>
            Are you sure you want to permanently delete client{' '}
            <strong className="text-slate-900 dark:text-white">{client.name}</strong>?
            {(client.servers?.length || 0) > 0 && (
              <span className="block mt-2 text-amber-600 dark:text-amber-400 font-medium">
                This client still has {client.servers.length} server(s). Remove or reassign them before deleting.
              </span>
            )}
          </>
        }
        onConfirm={handleDeleteClient}
      />
    </div>
  );
};
