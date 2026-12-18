import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';
import { HoldToDeleteButton } from './HoldToDeleteButton';

/**
 * Reusable confirmation popup with a 3-second horizontal hold-to-delete button.
 */
export const ConfirmDeleteModal = ({
  isOpen,
  onClose,
  title = 'Confirm Deletion',
  subtitle = 'This action is permanent and cannot be undone.',
  message,
  confirmLabel = 'Delete',
  onConfirm,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirm = async () => {
    if (!onConfirm) return;
    setIsDeleting(true);
    try {
      await onConfirm();
      onClose?.();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !isDeleting && onClose?.()}
      title={title}
      subtitle={subtitle}
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-500 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            {message}
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-[#888888]">
          Press and hold the red bar below for <strong className="text-slate-700 dark:text-slate-200">3 seconds</strong> until it fills from left to right to confirm deletion.
        </p>

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-[#1f1f1f]">
          <Button variant="outline" onClick={onClose} disabled={isDeleting}>
            Cancel
          </Button>
          <HoldToDeleteButton
            size="md"
            durationMs={3000}
            disabled={isDeleting}
            onConfirm={handleConfirm}
            className="min-w-[190px]"
          >
            {confirmLabel}
          </HoldToDeleteButton>
        </div>
      </div>
    </Modal>
  );
};
