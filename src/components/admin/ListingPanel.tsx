'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { formatPrice } from '@/lib/utils';
import { MESSAGE_TEMPLATES, REMOVE_REASONS, RESTORE_REASONS, actionLabel, adminError, formatDate, formatDateTime } from '@/lib/admin';
import { useActionDialog } from '@/components/admin/ActionDialog';

type Detail = {
  id: string; title: string; description: string | null; category: string; asking_price: number; product_age: string;
  photos: string[]; availability_window: string | null; item_condition?: string | null; meetup_spot?: string | null; status: 'active' | 'sold' | 'removed'; removed_reason: string | null;
  flagged: boolean; flagged_words: string[]; created_at: string; active_since: string; people_chatting: number;
  seller: { id: string; name: string; banned: boolean; warning_count: number; items_sold: number };
  offers: { id: string; amount: number; status: string; created_at: string; bidder_id: string; bidder_name: string | null }[];
  reports: { id: string; category: string; status: string; created_at: string }[];
  history: { id: string; action: string; reason: string | null; created_at: string; admin_name: string | null }[];
};

const STATUS_BADGE = { active: 'badge-success', sold: 'badge-info', removed: 'badge-danger' } as const;
const heading = 'mb-2 text-sm font-semibold text-slate-900 dark:text-white';

// Everything about one item, in a panel at the side of the list. Unlike the public page it also
// works for sold and removed items. Chats stay private: only the number of people is shown.
export default function ListingPanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { showToast } = useToast();
  const { ask, dialog, isOpen } = useActionDialog();
  const [supabase] = useState(() => createClient());
  const [item, setItem] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc('admin_get_listing', { p_id: id });
    if (rpcError) setError(adminError(rpcError, "Couldn't load this item."));
    else setItem(data as Detail);
  }, [supabase, id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the query resolves
    load();
    closeRef.current?.focus();
  }, [load]);

  useEffect(() => {
    if (isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const run = async (call: PromiseLike<{ error: unknown }>, done: string) => {
    setBusy(true);
    const { error: rpcError } = await call;
    setBusy(false);
    if (rpcError) {
      showToast(adminError(rpcError, "That didn't work. Please try again."), 'error');
      return;
    }
    showToast(done, 'success');
    await load();
    onChanged();
  };

  const remove = async () => {
    const reason = await ask({ title: 'Take this item down?', body: 'The seller is told. You can put it back later.', field: 'required', presets: REMOVE_REASONS, confirmLabel: 'Take down', danger: true });
    if (reason !== null) await run(supabase.rpc('admin_remove_listing', { target_listing: id, reason }), 'Item taken down');
  };
  const restore = async () => {
    const reason = await ask({ title: 'Put this item back up?', body: 'The seller is told.', field: 'optional', presets: RESTORE_REASONS, confirmLabel: 'Put back' });
    if (reason !== null) await run(supabase.rpc('admin_restore_listing', { p_listing: id, p_reason: reason || null }), 'Item is back up');
  };
  const message = async (seller: Detail['seller']) => {
    const text = await ask({ title: `Message ${seller.name}`, body: 'It shows up in their notifications with a link to this item.', field: 'required', fieldLabel: 'Message', maxLength: 1000, presets: MESSAGE_TEMPLATES, confirmLabel: 'Send' });
    if (text !== null) await run(supabase.rpc('admin_send_message', { p_target: seller.id, p_message: text, p_listing: id }), `Message sent to ${seller.name}`);
  };

  return (
    <div className="fixed inset-0 z-[90] flex justify-end" role="dialog" aria-modal="true" aria-label="Item details">
      <div className="absolute inset-0 bg-slate-900/40 dark:bg-black/60" onClick={onClose} aria-hidden="true" />
      <div className="relative flex h-full w-full max-w-lg flex-col overflow-y-auto overscroll-contain border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="min-w-0 truncate font-semibold text-slate-900 dark:text-white">{item?.title ?? 'Item'}</h2>
          <button ref={closeRef} type="button" onClick={onClose} className="btn-ghost px-3 py-1.5 text-sm">Close</button>
        </div>

        {error && <p className="p-8 text-center text-red-700 dark:text-red-300" role="alert">{error}</p>}
        {!item && !error && <div className="space-y-4 p-5" aria-busy="true"><div className="skeleton h-40" /><div className="skeleton h-24" /></div>}
        {item && (
          <div className="space-y-6 p-5 text-sm text-slate-700 dark:text-slate-300">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xl font-semibold text-slate-900 dark:text-white">{formatPrice(Number(item.asking_price))}</span>
                <span className={STATUS_BADGE[item.status]}>{item.status}</span>
                {item.removed_reason && <span className="text-xs text-slate-500">{{ seller: 'by the seller', admin: 'by a moderator', banned: 'seller banned', expired: 'expired' }[item.removed_reason]}</span>}
                {item.flagged && <span className="badge-warning">flagged</span>}
              </div>
              <p className="mt-1 text-xs text-slate-500">{[item.category, item.item_condition, item.product_age].filter(Boolean).join(' · ')} · posted {formatDate(item.created_at)}</p>
              {item.flagged && item.flagged_words.length > 0 && (
                <p className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-200">Mentions: {item.flagged_words.join(', ')}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {item.flagged && item.status === 'active' && (
                <button type="button" disabled={busy} onClick={() => run(supabase.rpc('admin_clear_flag', { target_listing: id }), 'Flag cleared')} className="btn-secondary px-3 py-1.5 text-sm">It&apos;s fine</button>
              )}
              {item.status === 'active' && <button type="button" disabled={busy} onClick={remove} className="btn-danger px-3 py-1.5 text-sm">Take down</button>}
              {item.status === 'removed' && item.removed_reason === 'admin' && <button type="button" disabled={busy} onClick={restore} className="btn-secondary px-3 py-1.5 text-sm">Put back</button>}
              <button type="button" disabled={busy} onClick={() => message(item.seller)} className="btn-secondary px-3 py-1.5 text-sm">Message seller</button>
              {item.status === 'active' && <Link href={`/listings/${item.id}`} className="btn-ghost px-3 py-1.5 text-sm">Open public page</Link>}
            </div>

            {item.photos.length > 0 && (
              <div className="flex gap-2 overflow-x-auto">
                {item.photos.map((src, i) => (
                  <a key={src} href={src} target="_blank" rel="noopener noreferrer" className="shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element -- already resized on upload */}
                    <img src={src} alt={`Photo ${i + 1}`} className="h-36 w-36 rounded-md object-cover" />
                  </a>
                ))}
              </div>
            )}
            {item.description && <p className="whitespace-pre-wrap break-words">{item.description}</p>}
            {(item.meetup_spot || item.availability_window) && (
              <p className="break-words text-xs text-slate-500">Meet-up: {[item.meetup_spot, item.availability_window].filter(Boolean).join(', ')}</p>
            )}

            <div>
              <h3 className={heading}>Seller</h3>
              <p>
                <Link href={`/admin/users/${item.seller.id}`} className="text-emerald-700 dark:text-emerald-400 hover:underline">{item.seller.name}</Link>
                {' '}· {item.seller.items_sold} sold{item.seller.warning_count > 0 && ` · ${item.seller.warning_count}/3 warnings`}{item.seller.banned && ' · banned'}
              </p>
            </div>

            <div>
              <h3 className={heading}>Offers ({item.offers.length}{item.offers.length === 20 ? '+' : ''})</h3>
              <p className="mb-2 text-xs text-slate-500">{item.people_chatting} {item.people_chatting === 1 ? 'person has' : 'people have'} chatted with the seller about it.</p>
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {item.offers.map((o) => (
                  <li key={o.id} className="flex items-baseline justify-between gap-3 py-1.5">
                    <Link href={`/admin/users/${o.bidder_id}`} className="min-w-0 truncate hover:underline">{o.bidder_name ?? 'A student'}</Link>
                    <span className="shrink-0">{formatPrice(Number(o.amount))} <span className="text-xs text-slate-500">{o.status}</span></span>
                  </li>
                ))}
              </ul>
            </div>

            {item.reports.length > 0 && (
              <div>
                <h3 className={heading}>Reports</h3>
                <ul className="space-y-1.5">
                  {item.reports.map((r) => (
                    <li key={r.id}>
                      <Link href={`/admin/reports?id=${r.id}`} className="text-emerald-700 dark:text-emerald-400 hover:underline">{r.category}</Link>
                      <span className="text-slate-500"> · {r.status} · {formatDate(r.created_at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {item.history.length > 0 && (
              <div>
                <h3 className={heading}>What admins did</h3>
                <ul className="space-y-2">
                  {item.history.map((h) => (
                    <li key={h.id}>
                      {actionLabel(h.action)} <span className="text-slate-500">· {h.admin_name ?? 'an admin'} · {formatDateTime(h.created_at)}</span>
                      {h.reason && <p className="text-slate-600 dark:text-slate-400">{h.reason}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}
