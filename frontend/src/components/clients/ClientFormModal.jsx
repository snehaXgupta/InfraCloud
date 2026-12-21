import React, { useEffect, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import api from '../../services/api';
import { useToast } from '../../context/ToastContext';

const INITIAL_FORM = {
  name: '',
  description: '',
  contactEmail: '',
  tier: 'Enterprise',
  sla: '99.95% High Availability',
  status: 'active',
};

const inputCls =
  'w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors';

/**
 * Shared Create / Edit modal for Client organizations.
 */
export const ClientFormModal = ({ isOpen, client = null, entityLabel = 'Client', onClose, onSaved }) => {
  const isEdit = Boolean(client?._id);
  const [formData, setFormData] = useState(INITIAL_FORM);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { success, error: showError } = useToast();

  useEffect(() => {
    if (!isOpen) return;
    if (client) {
      setFormData({
        name: client.name || '',
        description: client.description || '',
        contactEmail: client.contactEmail || '',
        tier: client.tier || 'Enterprise',
        sla: client.sla || '99.95% High Availability',
        status: client.status || 'active',
      });
    } else {
      setFormData(INITIAL_FORM);
    }
  }, [isOpen, client]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) return;
    setIsSubmitting(true);
    try {
      const res = isEdit
        ? await api.put(`/clients/${client._id}`, formData)
        : await api.post('/clients', formData);
      if (res.data?.success) {
        success(`${entityLabel} '${formData.name.trim()}' ${isEdit ? 'updated' : 'created'} successfully`);
        onSaved?.(res.data.data);
        onClose();
      }
    } catch (err) {
      showError(err.response?.data?.error || `Failed to ${isEdit ? 'update' : 'create'} ${entityLabel.toLowerCase()}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !isSubmitting && onClose?.()}
      title={isEdit ? `Edit ${entityLabel}: ${client?.name}` : `Create New ${entityLabel} Account`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">{entityLabel} Organization Name *</label>
          <input
            type="text"
            required
            placeholder="e.g. Apex Global Systems"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className={inputCls}
          />
        </div>

        <div>
          <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Technical Contact Email</label>
          <input
            type="email"
            placeholder="ops@clientdomain.com"
            value={formData.contactEmail}
            onChange={(e) => setFormData({ ...formData, contactEmail: e.target.value })}
            className={inputCls}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">SLA Level</label>
            <input
              type="text"
              value={formData.sla}
              onChange={(e) => setFormData({ ...formData, sla: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Subscription Tier</label>
            <select
              value={formData.tier}
              onChange={(e) => setFormData({ ...formData, tier: e.target.value })}
              className={inputCls}
            >
              <option value="Enterprise">Enterprise</option>
              <option value="Business">Business</option>
              <option value="Startup">Startup</option>
              <option value="Internal">Internal</option>
            </select>
          </div>
        </div>

        {isEdit && (
          <div>
            <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Status</label>
            <select
              value={formData.status}
              onChange={(e) => setFormData({ ...formData, status: e.target.value })}
              className={inputCls}
            >
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs text-slate-500 dark:text-[#888888] mb-1">Description &amp; Purpose</label>
          <textarea
            rows={3}
            placeholder="Brief description of the client's business domain..."
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            className={inputCls}
          />
        </div>

        <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSubmitting} leftIcon={isEdit ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}>
            {isEdit ? 'Save Changes' : `Create ${entityLabel}`}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
