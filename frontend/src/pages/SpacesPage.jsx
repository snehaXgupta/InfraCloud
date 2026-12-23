import React, { useState, useEffect } from 'react';
import {
  Database,
  Plus,
  Search,
  Lock,
  Globe,
  FileText,
  Upload,
  Trash2,
  Link2,
  Download,
  ArrowLeft,
  HardDrive,
  FolderOpen,
  Shield,
  RefreshCw,
} from 'lucide-react';
import { Card, CardHeader, CardBody } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { ConfirmDeleteModal } from '../components/common/ConfirmDeleteModal';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { LoadingSpinner, EmptyState } from '../components/common/LoadingSpinner';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { copyToClipboardSafe } from '../services/clipboard';

const formatBytes = (bytes = 0) => {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
};

const PROVIDERS = ['DigitalOcean Spaces', 'AWS S3', 'Azure Blob', 'GCS', 'MinIO'];

export const SpacesPage = () => {
  const { user } = useAuth();
  const { success, error: showError } = useToast();

  const canManage = ['Platform Admin', 'DevOps / Infrastructure', 'Project Admin', 'Client Admin'].includes(user?.role);

  const [buckets, setBuckets] = useState([]);
  const [summary, setSummary] = useState({ totalBuckets: 0, totalObjects: 0, totalBytes: 0, publicBuckets: 0, privateBuckets: 0 });
  const [clients, setClients] = useState([]);
  const [selectedBucket, setSelectedBucket] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [blobSearch, setBlobSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null); // { type: 'bucket' | 'blob', item }

  // Create Bucket Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bucketForm, setBucketForm] = useState({
    name: '',
    clientId: '',
    provider: 'DigitalOcean Spaces',
    region: 'nyc3',
    endpoint: '',
    visibility: 'private',
    cdnEnabled: false,
    versioning: false,
    quotaGb: 250,
    accessKey: '',
    secretKey: '',
  });

  // Upload Blob Modal
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [blobForm, setBlobForm] = useState({
    key: '',
    contentType: 'text/plain',
    storageClass: 'Standard',
    visibility: 'private',
    content: '',
    sizeBytes: '',
  });

  const fetchSpaces = async () => {
    try {
      const [spacesRes, clientsRes] = await Promise.all([
        api.get('/spaces'),
        api.get('/clients').catch(() => ({ data: { data: [] } })),
      ]);
      if (spacesRes.data?.success) {
        setBuckets(spacesRes.data.data || []);
        if (spacesRes.data.summary) setSummary(spacesRes.data.summary);
      }
      const clientList = clientsRes.data?.data || [];
      setClients(clientList);
      if (clientList.length > 0 && !bucketForm.clientId) {
        setBucketForm((p) => ({ ...p, clientId: clientList[0]._id }));
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to load Spaces buckets');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchSpaces();
  }, []);

  const openBucket = async (bucketId, query = '') => {
    try {
      const res = await api.get(`/spaces/${bucketId}${query ? `?search=${encodeURIComponent(query)}` : ''}`);
      if (res.data?.success) {
        setSelectedBucket(res.data.data);
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to open Space bucket');
    }
  };

  const handleCreateBucket = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const res = await api.post('/spaces', bucketForm);
      if (res.data?.success) {
        success(`Space bucket '${res.data.data.name}' created`);
        setIsCreateOpen(false);
        setBucketForm({
          name: '',
          clientId: clients[0]?._id || '',
          provider: 'DigitalOcean Spaces',
          region: 'nyc3',
          endpoint: '',
          visibility: 'private',
          cdnEnabled: false,
          versioning: false,
          quotaGb: 250,
          accessKey: '',
          secretKey: '',
        });
        fetchSpaces();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to create bucket');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleBucketVisibility = async (bucket) => {
    const nextVis = bucket.visibility === 'public-read' ? 'private' : 'public-read';
    try {
      const res = await api.patch(`/spaces/${bucket._id}`, { visibility: nextVis });
      if (res.data?.success) {
        success(`Bucket '${bucket.name}' is now ${nextVis}`);
        setSelectedBucket(res.data.data);
        fetchSpaces();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to update bucket visibility');
    }
  };

  const handleDeleteBucket = async (bucket) => {
    const hasObjects = (bucket.totalObjects || 0) > 0;
    try {
      await api.delete(`/spaces/${bucket._id}?force=${hasObjects ? 'true' : 'false'}`);
      success(`Bucket '${bucket.name}' deleted`);
      setSelectedBucket(null);
      fetchSpaces();
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to delete bucket');
    }
  };

  const handleFilePick = (e) => {
    const file = e.target.files?.[0];
    if (!file) {
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
    setBlobForm((prev) => ({
      ...prev,
      key: prev.key || file.name,
      contentType: file.type || 'application/octet-stream',
      sizeBytes: String(file.size),
    }));
  };

  const handleUploadBlob = async (e) => {
    e.preventDefault();
    if (!selectedBucket) return;
    setIsSubmitting(true);
    try {
      let res;
      if (selectedFile) {
        const qs = new URLSearchParams({
          key: blobForm.key.trim(),
          visibility: blobForm.visibility || selectedBucket.visibility || 'private',
          storageClass: blobForm.storageClass || 'Standard',
        }).toString();
        res = await api.post(`/spaces/${selectedBucket._id}/blobs/upload?${qs}`, selectedFile, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Upload-Content-Type': selectedFile.type || blobForm.contentType || 'application/octet-stream',
          },
          transformRequest: [(data) => data],
        });
      } else {
        const payload = {
          key: blobForm.key,
          contentType: blobForm.contentType,
          storageClass: blobForm.storageClass,
          visibility: blobForm.visibility,
          content: blobForm.content,
          ...(blobForm.sizeBytes !== '' ? { sizeBytes: Number(blobForm.sizeBytes) } : {}),
        };
        res = await api.post(`/spaces/${selectedBucket._id}/blobs`, payload);
      }
      if (res.data?.success) {
        success(`Uploaded blob '${blobForm.key}'`);
        setSelectedBucket(res.data.data);
        setIsUploadOpen(false);
        setSelectedFile(null);
        setBlobForm({
          key: '',
          contentType: 'text/plain',
          storageClass: 'Standard',
          visibility: selectedBucket.visibility || 'private',
          content: '',
          sizeBytes: '',
        });
        fetchSpaces();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to upload blob');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleBlobVisibility = async (blob) => {
    if (!selectedBucket) return;
    const nextVis = blob.visibility === 'public-read' ? 'private' : 'public-read';
    try {
      const res = await api.patch(`/spaces/${selectedBucket._id}/blobs`, {
        key: blob.key,
        visibility: nextVis,
      });
      if (res.data?.success) {
        setSelectedBucket(res.data.data);
        success(`Blob '${blob.key}' set to ${nextVis}`);
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to update blob');
    }
  };

  const handleDeleteBlob = async (blob) => {
    if (!selectedBucket) return;
    try {
      const res = await api.delete(`/spaces/${selectedBucket._id}/blobs?key=${encodeURIComponent(blob.key)}`);
      if (res.data?.success) {
        setSelectedBucket(res.data.data);
        success(`Deleted '${blob.key}'`);
        fetchSpaces();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to delete blob');
    }
  };

  const handlePresign = async (blob, openDownload = false) => {
    if (!selectedBucket) return;
    try {
      const res = await api.post(`/spaces/${selectedBucket._id}/blobs/presign`, {
        key: blob.key,
        expiresInSeconds: 3600,
      });
      if (res.data?.success) {
        const rawUrl = res.data.data.url;
        const fullUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `${window.location.origin}${rawUrl}`;
        if (openDownload) {
          window.open(fullUrl, '_blank', 'noopener,noreferrer');
        } else {
          await copyToClipboardSafe(fullUrl);
          success('Signed URL copied (valid for 1 hour)');
        }
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to generate signed link');
    }
  };

  const filteredBuckets = buckets.filter(
    (b) =>
      b.name.toLowerCase().includes(search.toLowerCase()) ||
      b.provider?.toLowerCase().includes(search.toLowerCase()) ||
      b.region?.toLowerCase().includes(search.toLowerCase()) ||
      b.clientId?.name?.toLowerCase().includes(search.toLowerCase())
  );

  // ── Bucket / Blob Browser Detail View ─────────────────────────────────────
  if (selectedBucket) {
    const blobs = (selectedBucket.blobs || []).filter(
      (b) => !blobSearch || b.key.toLowerCase().includes(blobSearch.toLowerCase())
    );
    const quotaBytes = (selectedBucket.quotaGb || 250) * 1024 * 1024 * 1024;
    const usedPct = Math.min(100, Math.round(((selectedBucket.totalBytes || 0) / quotaBytes) * 1000) / 10);

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSelectedBucket(null);
                setBlobSearch('');
              }}
              leftIcon={<ArrowLeft className="w-4 h-4" />}
            >
              All Buckets
            </Button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900 dark:text-white font-mono">{selectedBucket.name}</h1>
                <Badge variant={selectedBucket.visibility === 'public-read' ? 'warning' : 'healthy'} size="sm">
                  {selectedBucket.visibility === 'public-read' ? 'Public Read' : 'Private'}
                </Badge>
                {selectedBucket.liveSync && (
                  <Badge variant="healthy" size="sm">
                    {selectedBucket.liveProvider === 'azure' ? 'Live Azure Sync' : 'Live S3 Sync'}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-[#888] mt-0.5 font-mono">
                {selectedBucket.provider} · {selectedBucket.region} · Client: {selectedBucket.clientId?.name || 'Workspace'}
              </p>
              {selectedBucket.liveSyncError && (
                <p className="text-xs text-amber-500 mt-1 font-mono">Sync warning: {selectedBucket.liveSyncError}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => openBucket(selectedBucket._id)} leftIcon={<RefreshCw className="w-3.5 h-3.5" />}>
              Refresh
            </Button>
            {canManage && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleToggleBucketVisibility(selectedBucket)}
                  leftIcon={selectedBucket.visibility === 'public-read' ? <Lock className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                >
                  Make {selectedBucket.visibility === 'public-read' ? 'Private' : 'Public'}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setSelectedFile(null);
                    setBlobForm({
                      key: '',
                      contentType: 'text/plain',
                      storageClass: 'Standard',
                      visibility: selectedBucket.visibility || 'private',
                      content: '',
                      sizeBytes: '',
                    });
                    setIsUploadOpen(true);
                  }}
                  leftIcon={<Upload className="w-3.5 h-3.5" />}
                >
                  Upload Blob
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setDeleteTarget({ type: 'bucket', item: selectedBucket })}
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete Bucket
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Bucket Stats Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="p-4">
            <div className="text-[11px] font-mono text-slate-500 dark:text-[#888]">Objects / Blobs</div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">{selectedBucket.totalObjects || 0}</div>
          </Card>
          <Card className="p-4">
            <div className="text-[11px] font-mono text-slate-500 dark:text-[#888]">Storage Used</div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">
              {formatBytes(selectedBucket.totalBytes)} <span className="text-xs font-normal text-slate-500">/ {selectedBucket.quotaGb} GB ({usedPct}%)</span>
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-[11px] font-mono text-slate-500 dark:text-[#888]">CDN &amp; Versioning</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white mt-1.5">
              CDN: {selectedBucket.cdnEnabled ? 'Enabled' : 'Off'} · Versioning: {selectedBucket.versioning ? 'On' : 'Off'}
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-[11px] font-mono text-slate-500 dark:text-[#888]">Endpoint</div>
            <div className="text-xs font-mono text-slate-700 dark:text-slate-300 mt-2 truncate">
              {selectedBucket.endpoint || `${selectedBucket.name}.${selectedBucket.region}.spaces.internal`}
            </div>
          </Card>
        </div>

        {/* Blob Browser Table */}
        <Card>
          <CardHeader
            title="Blobs & Objects"
            subtitle={`${blobs.length} object(s) in ${selectedBucket.name}`}
            action={
              <div className="relative max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter by key or folder..."
                  value={blobSearch}
                  onChange={(e) => setBlobSearch(e.target.value)}
                  className="bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg pl-8 pr-3 py-1 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-400 dark:focus:border-white"
                />
              </div>
            }
          />
          <div className="overflow-x-auto">
            {blobs.length === 0 ? (
              <EmptyState
                icon={FolderOpen}
                title="No blobs in this bucket"
                description="Upload files, backups, or configuration blobs to store and share them."
                actionLabel={canManage ? 'Upload Blob' : undefined}
                onAction={canManage ? () => setIsUploadOpen(true) : undefined}
              />
            ) : (
              <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-[#050505] text-[11px] uppercase font-mono text-slate-500 dark:text-[#888888] border-b border-slate-200 dark:border-[#1f1f1f]">
                  <tr>
                    <th className="px-5 py-3">Key / Path</th>
                    <th className="px-5 py-3">Content Type</th>
                    <th className="px-5 py-3">Size</th>
                    <th className="px-5 py-3">Class</th>
                    <th className="px-5 py-3">Visibility</th>
                    <th className="px-5 py-3">Modified</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1f1f1f] font-mono">
                  {blobs.map((blob) => (
                    <tr key={blob._id || blob.key} className="hover:bg-slate-50 dark:hover:bg-[#111111]">
                      <td className="px-5 py-3 font-medium text-slate-900 dark:text-white flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate max-w-xs">{blob.key}</span>
                      </td>
                      <td className="px-5 py-3 text-[11px] text-slate-500">{blob.contentType}</td>
                      <td className="px-5 py-3 text-[11px]">{formatBytes(blob.sizeBytes)}</td>
                      <td className="px-5 py-3 text-[11px]">{blob.storageClass}</td>
                      <td className="px-5 py-3">
                        <button
                          type="button"
                          disabled={!canManage}
                          onClick={() => handleToggleBlobVisibility(blob)}
                          className="cursor-pointer disabled:cursor-default"
                          title={canManage ? 'Click to toggle visibility' : ''}
                        >
                          <Badge variant={blob.visibility === 'public-read' ? 'warning' : 'neutral'} size="sm">
                            {blob.visibility === 'public-read' ? 'Public' : 'Private'}
                          </Badge>
                        </button>
                      </td>
                      <td className="px-5 py-3 text-[11px] text-slate-500">
                        {new Date(blob.lastModified).toLocaleString()}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="xs" variant="outline" onClick={() => handlePresign(blob, false)} title="Copy 1-hour signed URL">
                            <Link2 className="w-3 h-3" />
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => handlePresign(blob, true)} title="Download">
                            <Download className="w-3 h-3" />
                          </Button>
                          {canManage && (
                            <Button
                              size="xs"
                              variant="danger"
                              onClick={() => setDeleteTarget({ type: 'blob', item: blob })}
                              title={`Delete blob '${blob.key}'`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>

        {/* Upload Blob Modal */}
        <Modal isOpen={isUploadOpen} onClose={() => setIsUploadOpen(false)} title={`Upload Blob to ${selectedBucket.name}`}>
          <form onSubmit={handleUploadBlob} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Choose File (any binary or text file, up to 50 MB)</label>
              <input
                type="file"
                onChange={handleFilePick}
                className="w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-slate-200 dark:file:bg-[#1f1f1f] file:text-slate-900 dark:file:text-white cursor-pointer"
              />
              {selectedFile && (
                <p className="text-[11px] font-mono text-emerald-500 mt-1">
                  Ready to upload binary: {selectedFile.name} ({formatBytes(selectedFile.size)})
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Object Key / Path *</label>
              <input
                type="text"
                required
                placeholder="e.g. backups/2026-12/postgres.sql"
                value={blobForm.key}
                onChange={(e) => setBlobForm({ ...blobForm, key: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Visibility</label>
                <select
                  value={blobForm.visibility}
                  onChange={(e) => setBlobForm({ ...blobForm, visibility: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
                >
                  <option value="private">Private (Signed URL required)</option>
                  <option value="public-read">Public Read</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Storage Class</label>
                <select
                  value={blobForm.storageClass}
                  onChange={(e) => setBlobForm({ ...blobForm, storageClass: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
                >
                  <option value="Standard">Standard</option>
                  <option value="Infrequent Access">Infrequent Access</option>
                  <option value="Archive">Archive</option>
                </select>
              </div>
            </div>

            {!selectedFile && (
              <div>
                <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Content / Payload (for text/config blobs)</label>
                <textarea
                  rows={4}
                  placeholder="Paste text/JSON or leave blank if attaching metadata..."
                  value={blobForm.content}
                  onChange={(e) => setBlobForm({ ...blobForm, content: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>
            )}

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
              <Button variant="outline" onClick={() => setIsUploadOpen(false)} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" isLoading={isSubmitting} leftIcon={<Upload className="w-4 h-4" />}>
                Save Blob
              </Button>
            </div>
          </form>
        </Modal>

        <ConfirmDeleteModal
          isOpen={!!deleteTarget}
          onClose={() => setDeleteTarget(null)}
          title={deleteTarget?.type === 'bucket' ? 'Delete Space Bucket' : 'Delete Blob'}
          confirmLabel={deleteTarget?.type === 'bucket' ? 'Delete Bucket' : 'Delete Blob'}
          message={
            deleteTarget?.type === 'bucket' ? (
              (deleteTarget.item?.totalObjects || 0) > 0 ? (
                <>
                  Delete bucket <strong className="text-slate-900 dark:text-white font-mono">{deleteTarget.item.name}</strong> and all{' '}
                  <strong>{deleteTarget.item.totalObjects}</strong> blob(s) inside it?
                </>
              ) : (
                <>
                  Delete empty bucket <strong className="text-slate-900 dark:text-white font-mono">{deleteTarget.item?.name}</strong>?
                </>
              )
            ) : deleteTarget?.type === 'blob' ? (
              <>
                Are you sure you want to delete blob <strong className="text-slate-900 dark:text-white font-mono">{deleteTarget.item?.key}</strong>?
              </>
            ) : null
          }
          onConfirm={() =>
            deleteTarget?.type === 'bucket'
              ? handleDeleteBucket(deleteTarget.item)
              : handleDeleteBlob(deleteTarget?.item)
          }
        />
      </div>
    );
  }

  // ── Spaces / Buckets Overview List ────────────────────────────────────────
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <Database className="w-6 h-6 text-slate-700 dark:text-white" />
            Spaces — Buckets &amp; Blob Storage
          </h1>
          <p className="text-xs text-slate-500 dark:text-[#888888] mt-1">
            Client-isolated object storage buckets, blobs, access policies, and signed download links.
          </p>
        </div>

        {canManage && (
          <Button variant="primary" size="sm" onClick={() => setIsCreateOpen(true)} leftIcon={<Plus className="w-4 h-4" />}>
            Create Space Bucket
          </Button>
        )}
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888] flex items-center justify-between">
            <span>Buckets</span>
            <Database className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{summary.totalBuckets}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888] flex items-center justify-between">
            <span>Total Blobs</span>
            <FileText className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{summary.totalObjects}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888] flex items-center justify-between">
            <span>Storage Used</span>
            <HardDrive className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{formatBytes(summary.totalBytes)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-[#888] flex items-center justify-between">
            <span>Access Split</span>
            <Shield className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-sm font-semibold text-slate-900 dark:text-white mt-3 font-mono">
            {summary.privateBuckets} Private · {summary.publicBuckets} Public
          </div>
        </Card>
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 dark:text-[#666666] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          placeholder="Search buckets by name, provider, region, or client..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white"
        />
      </div>

      {/* Buckets Grid */}
      {isLoading ? (
        <LoadingSpinner fullPage label="Loading Space buckets..." />
      ) : filteredBuckets.length === 0 ? (
        <EmptyState
          icon={Database}
          title="No Space buckets yet"
          description="Create an object storage bucket to manage blobs, backups, and static assets per client."
          actionLabel={canManage ? 'Create Space Bucket' : undefined}
          onAction={canManage ? () => setIsCreateOpen(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredBuckets.map((bucket) => (
            <Card key={bucket._id} hoverEffect onClick={() => openBucket(bucket._id)} className="p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#888]">
                      {bucket.provider} · {bucket.region}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white font-mono mt-0.5 truncate">{bucket.name}</h3>
                  </div>
                  <Badge variant={bucket.visibility === 'public-read' ? 'warning' : 'healthy'} size="sm">
                    {bucket.visibility === 'public-read' ? 'Public' : 'Private'}
                  </Badge>
                </div>

                <div className="text-xs text-slate-500 dark:text-[#888] mt-2">
                  Client: <span className="text-slate-800 dark:text-slate-200 font-medium">{bucket.clientId?.name || 'Workspace'}</span>
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-slate-200 dark:border-[#1f1f1f] flex items-center justify-between text-xs font-mono text-slate-600 dark:text-[#888]">
                <span>{bucket.totalObjects || 0} blobs</span>
                <span>{formatBytes(bucket.totalBytes)} / {bucket.quotaGb} GB</span>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Create Space Bucket Modal */}
      <Modal isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="Create Space Bucket" maxWidth="max-w-lg">
        <form onSubmit={handleCreateBucket} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">
                {bucketForm.provider === 'Azure Blob' ? 'Container Name *' : 'Bucket Name *'}
              </label>
              <input
                type="text"
                required
                placeholder={bucketForm.provider === 'Azure Blob' ? 'db-backups' : 'prod-media-assets'}
                value={bucketForm.name}
                onChange={(e) => setBucketForm({ ...bucketForm, name: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Client *</label>
              <select
                required
                value={bucketForm.clientId}
                onChange={(e) => setBucketForm({ ...bucketForm, clientId: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {clients.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Provider</label>
              <select
                value={bucketForm.provider}
                onChange={(e) => {
                  const nextProvider = e.target.value;
                  setBucketForm({
                    ...bucketForm,
                    provider: nextProvider,
                    region: nextProvider === 'Azure Blob' ? 'eastus' : nextProvider === 'DigitalOcean Spaces' ? 'nyc3' : 'us-east-1',
                  });
                }}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Region</label>
              <input
                type="text"
                value={bucketForm.region}
                onChange={(e) => setBucketForm({ ...bucketForm, region: e.target.value })}
                placeholder="nyc3 / us-east-1"
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Quota (GB)</label>
              <input
                type="number"
                min={1}
                value={bucketForm.quotaGb}
                onChange={(e) => setBucketForm({ ...bucketForm, quotaGb: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Visibility</label>
              <select
                value={bucketForm.visibility}
                onChange={(e) => setBucketForm({ ...bucketForm, visibility: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                <option value="private">Private</option>
                <option value="public-read">Public Read</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">
                {bucketForm.provider === 'Azure Blob' ? 'Blob Endpoint (auto from account)' : 'Custom S3 Endpoint (optional)'}
              </label>
              <input
                type="text"
                placeholder={
                  bucketForm.provider === 'Azure Blob'
                    ? bucketForm.accessKey
                      ? `https://${bucketForm.accessKey}.blob.core.windows.net`
                      : 'https://<storageaccount>.blob.core.windows.net'
                    : 'https://nyc3.digitaloceanspaces.com'
                }
                value={bucketForm.endpoint}
                onChange={(e) => setBucketForm({ ...bucketForm, endpoint: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">
                {bucketForm.provider === 'Azure Blob' ? 'Storage Account Name' : 'Access Key (optional, encrypted)'}
              </label>
              <input
                type="text"
                placeholder={bucketForm.provider === 'Azure Blob' ? 'myazurestorage' : 'DO00...'}
                value={bucketForm.accessKey}
                onChange={(e) => setBucketForm({ ...bucketForm, accessKey: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">
                {bucketForm.provider === 'Azure Blob' ? 'Account Key or Connection String' : 'Secret Key (optional, encrypted)'}
              </label>
              <input
                type="password"
                placeholder={bucketForm.provider === 'Azure Blob' ? 'key1 or DefaultEndpointsProtocol=https;...' : '••••••••'}
                value={bucketForm.secretKey}
                onChange={(e) => setBucketForm({ ...bucketForm, secretKey: e.target.value })}
                className="w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <div className="flex items-center gap-6 text-xs text-slate-600 dark:text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={bucketForm.cdnEnabled}
                onChange={(e) => setBucketForm({ ...bucketForm, cdnEnabled: e.target.checked })}
              />
              Enable Edge CDN
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={bucketForm.versioning}
                onChange={(e) => setBucketForm({ ...bucketForm, versioning: e.target.checked })}
              />
              Enable Object Versioning
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
            <Button variant="outline" onClick={() => setIsCreateOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting} leftIcon={<Plus className="w-4 h-4" />}>
              Create Bucket
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
