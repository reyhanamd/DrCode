'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { useBodyScrollLock } from '@/components/shell/workspace-shell';

export interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  description: string;
  itemName?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDeleteModal({
  open,
  title,
  description,
  itemName,
  confirmLabel = 'Confirm Delete',
  cancelLabel = 'Cancel',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDeleteModalProps) {
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-modal-title"
    >
      <button
        type="button"
        aria-label="Close confirmation dialog"
        disabled={busy}
        onClick={onCancel}
        className="fixed inset-0 bg-[#0e0d22]/60 backdrop-blur-sm cursor-default"
      />

      <div className="relative z-10 w-full max-w-md rounded-2xl bg-white border border-[#e4e6f6] shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-red-600" />
            </div>
            <div className="min-w-0">
              <h2
                id="confirm-delete-modal-title"
                className="text-[16px] font-bold text-[#17153b] leading-snug"
              >
                {title}
              </h2>
              <p className="text-[13px] text-[#565878] mt-1 leading-relaxed">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Cancel"
            className="p-1.5 rounded-lg text-[#8386a6] hover:text-[#17153b] hover:bg-[#f5f6ff] disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {itemName && (
          <div className="px-3.5 py-2.5 rounded-xl bg-[#f8f8fc] border border-[#e4e6f6] text-[12.5px] font-mono text-[#17153b] break-all">
            {itemName}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 rounded-xl bg-white border border-[#dfe2f7] text-[13px] font-semibold text-[#454768] hover:text-[#17153b] hover:border-[#b9bfe8] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[13px] font-semibold disabled:opacity-60 shadow-sm"
          >
            {busy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>{confirmLabel}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
