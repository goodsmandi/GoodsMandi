'use client';

import { useCallback, useState } from 'react';
import { Modal } from '@/components/ui/Modal';

type Ask = {
  title: string;
  body?: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** Whether there's a box to write in, and whether it must be filled */
  field?: 'required' | 'optional' | 'none';
  fieldLabel?: string;
  placeholder?: string;
  maxLength?: number;
  /** Ready-made texts: one tap fills the box, and it can still be edited */
  presets?: string[];
};

// One dialog for every admin action, instead of the browser's own pop-ups. `ask` resolves to
// the text in the box ('' if there is none), or null if the admin changed their mind.
export function useActionDialog() {
  const [open, setOpen] = useState<{ config: Ask; resolve: (answer: string | null) => void } | null>(null);

  const ask = useCallback((config: Ask) => new Promise<string | null>((resolve) => setOpen({ config, resolve })), []);

  const finish = useCallback((answer: string | null) => {
    open?.resolve(answer);
    setOpen(null);
  }, [open]);
  const cancel = useCallback(() => finish(null), [finish]);

  const dialog = open && (
    <Modal isOpen onClose={cancel} title={open.config.title}>
      <DialogForm config={open.config} onDone={finish} />
    </Modal>
  );
  return { ask, dialog, isOpen: open !== null };
}

function DialogForm({ config, onDone }: { config: Ask; onDone: (answer: string | null) => void }) {
  const [text, setText] = useState('');
  const field = config.field ?? 'none';
  const max = config.maxLength ?? 500;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (field === 'required' && !text.trim()) return;
        onDone(text.trim());
      }}
    >
      {config.body && <div className="mb-4 text-sm text-slate-700 dark:text-slate-300">{config.body}</div>}
      {field !== 'none' && (
        <>
          {config.presets && (
            <div className="mb-3 flex flex-wrap gap-2">
              {config.presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={text === preset}
                  onClick={() => setText(preset)}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                    text === preset
                      ? 'border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-300'
                      : 'border-slate-300 text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 dark:hover:border-slate-500'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          )}
          <label htmlFor="admin-dialog-text" className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
            {config.fieldLabel ?? 'Reason (saved in the activity log)'}
            {field === 'optional' && <span className="font-normal text-slate-500"> (optional)</span>}
          </label>
          <textarea
            id="admin-dialog-text"
            autoFocus
            rows={3}
            maxLength={max}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={config.placeholder}
            className="input-field resize-y text-sm"
          />
        </>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={() => onDone(null)} className="btn-ghost">Cancel</button>
        <button
          type="submit"
          autoFocus={field === 'none'}
          disabled={field === 'required' && !text.trim()}
          className={config.danger ? 'btn-danger disabled:cursor-not-allowed disabled:opacity-50' : 'btn-primary'}
        >
          {config.confirmLabel}
        </button>
      </div>
    </form>
  );
}
