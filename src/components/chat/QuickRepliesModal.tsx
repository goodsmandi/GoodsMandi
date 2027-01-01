'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { QUICK_REPLY_LIMIT, QUICK_REPLY_MAX } from '@/lib/chat';
import { Icon } from './icons';

type Props = {
  replies: string[];
  /** True when they are the person's own, not the standard ones */
  custom: boolean;
  /** Null goes back to the standard ones. Returns false when saving failed. */
  onSave: (replies: string[] | null) => Promise<boolean>;
  onClose: () => void;
};

export default function QuickRepliesModal({ replies, custom, onSave, onClose }: Props) {
  const [rows, setRows] = useState(() => replies.map((text, id) => ({ id, text })));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async (next: string[] | null) => {
    setBusy(true);
    setFailed(false);
    const ok = await onSave(next);
    setBusy(false);
    if (ok) onClose();
    else setFailed(true);
  };

  return (
    <Modal isOpen onClose={onClose} title="Your quick replies">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const clean = [...new Set(rows.map((r) => r.text.trim()).filter(Boolean))];
          save(clean.length ? clean : null);
        }}
      >
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Shown above the message box in all your chats, when you buy and when you sell.</p>
        <ul className="max-h-[50dvh] space-y-2 overflow-y-auto p-0.5">
          {rows.map((row, i) => (
            <li key={row.id} className="flex items-center gap-2">
              <input
                value={row.text}
                maxLength={QUICK_REPLY_MAX}
                aria-label={`Quick reply ${i + 1}`}
                onChange={(e) => setRows(rows.map((r) => (r.id === row.id ? { ...r, text: e.target.value } : r)))}
                className="input-field py-2 text-sm"
              />
              <button type="button" onClick={() => setRows(rows.filter((r) => r.id !== row.id))} className="rounded-full p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-600" aria-label={`Remove quick reply ${i + 1}`}>
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
        {rows.length < QUICK_REPLY_LIMIT && (
          <button type="button" onClick={() => setRows([...rows, { id: Math.max(-1, ...rows.map((r) => r.id)) + 1, text: '' }])} className="mt-2 flex items-center gap-1.5 text-sm font-medium text-brand-700 dark:text-brand-400 hover:underline">
            <Icon name="plus" /> Add a reply
          </button>
        )}
        {failed && <p className="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">Couldn’t save that. Please try again.</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {custom && (
            <button type="button" disabled={busy} onClick={() => save(null)} className="mr-auto px-1 py-2 text-sm text-slate-600 dark:text-slate-400 hover:underline">Use the standard ones</button>
          )}
          <button type="button" onClick={onClose} disabled={busy} className="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="btn-primary px-4 py-2 text-sm">{busy ? 'Saving...' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}
