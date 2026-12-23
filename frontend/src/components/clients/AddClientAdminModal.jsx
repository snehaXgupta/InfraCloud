import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, UserPlus } from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import api from '../../services/api';
import { useToast } from '../../context/ToastContext';

const inputCls =
  'w-full bg-slate-50 dark:bg-black border border-slate-200 dark:border-[#222222] rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#666666] focus:outline-none focus:border-slate-400 dark:focus:border-white transition-colors';

/**
 * Popup opened immediately after creating a Client so Platform Admin can set up
 * that Client's initial Client Admin login (works with dummy/internal emails).
 */
export const AddClientAdminModal = ({ isOpen, client = null, onClose, onCreated }) => {
  const { success, error: showError } = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(client?.name ? `${client.name} Admin` : '');
    setEmail(client?.contactEmail || '');
    setPassword('');
    setShowPassword(false);
  }, [isOpen, client]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!client?._id) return;
    setIsSubmitting(true);
    try {
      const res = await api.post('/users', {
        name: name.trim(),
        email: email.trim(),
        password,
        role: 'Client Admin',
        assignedClients: [client._id],
      });
      if (res.data?.success) {
        success(`Client Admin '${name.trim()}' created — ready to log in`);
        onCreated?.(res.data.data);
        onClose?.();
      }
    } catch (err) {
      showError(err.response?.data?.error || 'Failed to create Client Admin');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !isSubmitting && onClose?.()}
      title={`Add Client Admin · ${client?.name || 'New Client'}`}
      subtitle="Set login credentials for this client's admin. Once signed in, they can add employees, pick roles, and set passwords under their workspace."
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div>
          <label className="block text-slate-500 dark:text-[#888888] mb-1">Admin Name *</label>
          <input
            type="text"
            required
            placeholder="e.g. Priya Verma"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </div>

        <div>
          <label className="block text-slate-500 dark:text-[#888888] mb-1">Login Email (dummy or real) *</label>
          <input
            type="email"
            required
            placeholder="admin@client.local"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`${inputCls} font-mono`}
          />
        </div>

        <div>
          <label className="block text-slate-500 dark:text-[#888888] mb-1 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5" />
            <span>Password *</span>
          </label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              required
              placeholder="Min 8 chars, upper + lower + number/symbol"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${inputCls} pr-9 font-mono`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              title={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-[#777777] mt-1">
            Must be 8+ characters with uppercase, lowercase, and at least one number or symbol.
          </p>
        </div>

        <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-[#1f1f1f]">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            Skip for now
          </Button>
          <Button type="submit" isLoading={isSubmitting} leftIcon={<UserPlus className="w-3.5 h-3.5" />}>
            Create Client Admin
          </Button>
        </div>
      </form>
    </Modal>
  );
};
