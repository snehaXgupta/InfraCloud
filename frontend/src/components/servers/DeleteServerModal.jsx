import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { HoldToDeleteButton } from '../common/HoldToDeleteButton';
import api from '../../services/api';
import { useToast } from '../../context/ToastContext';

export const DeleteServerModal = ({ isOpen, server, onClose, onServerDeleted }) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const { success, error: showError } = useToast();

  const handleDelete = async () => {
    if (!server?._id) return;
    setIsDeleting(true);
    try {
      const res = await api.delete(`/servers/${server._id}`);
      if (res.data?.success) {
        success(`Droplet '${server.name}' destroyed successfully`);
        if (onServerDeleted) onServerDeleted(server._id);
        onClose();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to destroy server');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Destroy Droplet Instance"
      subtitle="This action is permanent and cannot be undone."
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        <div className="p-4 rounded-xl bg-rose-950/30 border border-rose-900/50 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-300">
            Are you sure you want to permanently delete{' '}
            <strong className="text-white font-mono">{server?.name}</strong> (
            <span className="font-mono text-slate-400">{server?.network?.publicIp}</span>)? All telemetry and attached logs will be removed.
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-[#888888]">
          Press and hold the red bar below for <strong className="text-slate-700 dark:text-slate-200">3 seconds</strong> until it fills from left to right to destroy this server.
        </p>

        <div className="flex justify-end gap-3 pt-2 border-t border-slate-200 dark:border-[#1f1f1f]">
          <Button variant="outline" onClick={onClose} disabled={isDeleting}>
            Cancel
          </Button>
          <HoldToDeleteButton
            size="md"
            durationMs={3000}
            variant="danger"
            onConfirm={handleDelete}
            disabled={isDeleting}
            title="Hold for 3 seconds to destroy server"
            className="min-w-[205px]"
          >
            Destroy Server
          </HoldToDeleteButton>
        </div>
      </div>
    </Modal>
  );
};
