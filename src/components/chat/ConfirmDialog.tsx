'use client';

import { Modal } from '@/components/ui/Modal';

type Props = {
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

/** Asks once before something that matters. Shown while it is mounted. */
export default function ConfirmDialog({ title, children, confirmLabel, danger, onConfirm, onClose }: Props) {
  return (
    <Modal isOpen onClose={onClose} title={title}>
      <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">{children}</div>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" autoFocus={danger} onClick={onClose} className="btn-secondary px-4 py-2 text-sm">
          Cancel
        </button>
        <button
          type="button"
          autoFocus={!danger}
          onClick={() => {
            onClose();
            onConfirm();
          }}
          className={`${danger ? 'btn-danger' : 'btn-primary'} px-4 py-2 text-sm`}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
