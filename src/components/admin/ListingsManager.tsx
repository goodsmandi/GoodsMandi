'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { formatPrice } from '@/lib/utils';
import { CATEGORY_OTHER, LISTING_CATEGORIES } from '@/lib/constants';
import { PAGE_SIZE, REMOVE_REASONS, RESTORE_REASONS, adminError, formatDate, type Counts, type ListingFilter } from '@/lib/admin';
import { FilterChips, Pager, SelectionBar, SortSelect, Thumb } from '@/components/admin/ui';
import { useActionDialog } from '@/components/admin/ActionDialog';
import ListingPanel from '@/components/admin/ListingPanel';
import SearchInput from '@/components/admin/SearchInput';
import { oneOf, pageNumber, useListParams } from '@/components/admin/hooks';

type ListingRow = {
  id: string;
  title: string;
  seller_id: string;
  seller_name: string | null;
  asking_price: number | string;
  category: string;
  status: 'active' | 'sold' | 'removed';
  removed_reason: 'seller' | 'admin' | 'banned' | 'expired' | null;
  flagged: boolean;
  created_at: string;
  offers: number;
  photo: string | null;
  flagged_words: string[];
  reports_waiting: number;
  total_count: number;
};

const FILTERS: { value: ListingFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'flagged', label: 'Flagged' },
  { value: 'reported', label: 'Report waiting' },
  { value: 'quiet', label: 'No offers in 14 days' },
  { value: 'sold', label: 'Sold' },
  { value: 'removed', label: 'Removed' },
  { value: 'expired', label: 'Expired' },
];

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'offers', label: 'Most offers' },
  { value: 'price_high', label: 'Highest price' },
  { value: 'price_low', label: 'Lowest price' },
] as const;

const CATEGORIES = ['', ...LISTING_CATEGORIES, CATEGORY_OTHER];
const FILTER_VALUES = FILTERS.map((f) => f.value);
const SORT_VALUES = SORTS.map((s) => s.value);
const STATUS_BADGE = { active: 'badge-success', sold: 'badge-info', removed: 'badge-danger' } as const;
const REASON_LABEL = { seller: 'by seller', admin: 'by a moderator', banned: 'seller banned', expired: 'expired' } as const;

export default function ListingsManager() {
  const router = useRouter();
  const { showToast } = useToast();
  const { ask, dialog } = useActionDialog();
  const [supabase] = useState(() => createClient());
  const [params, setParams] = useListParams();
  const query = params.get('q') ?? '';
  const filter = oneOf(params.get('filter'), FILTER_VALUES);
  const sort = oneOf(params.get('sort'), SORT_VALUES);
  const category = oneOf(params.get('category'), CATEGORIES);
  const page = pageNumber(params.get('page'));
  const openItem = params.get('item');

  const [rows, setRows] = useState<ListingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Counts['listings'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    const id = ++requestId.current;
    async function load() {
      setLoading(true);
      const [list, numbers] = await Promise.all([
        supabase.rpc('admin_list_listings', {
          p_search: query, p_filter: filter, p_sort: sort, p_category: category || null, p_limit: PAGE_SIZE, p_offset: page * PAGE_SIZE,
        }),
        supabase.rpc('admin_counts'),
      ]);
      if (id !== requestId.current) return;
      if (list.error) setError(adminError(list.error, "Couldn't load listings."));
      else {
        const data = (list.data as ListingRow[] | null) ?? [];
        setRows(data);
        setTotal(data.length > 0 ? Number(data[0].total_count) : 0);
        setError(null);
      }
      if (!numbers.error) setCounts((numbers.data as Counts).listings);
      setChosen(new Set());
      setLoading(false);
    }
    load();
  }, [supabase, query, filter, sort, category, page, reloadKey]);

  const onSearch = useCallback((q: string) => setParams({ q, page: null }), [setParams]);
  const closePanel = useCallback(() => setParams({ item: null }), [setParams]);
  const changed = useCallback(() => {
    setReloadKey((k) => k + 1);
    router.refresh();
  }, [router]);

  // Takes items down or clears their flags, one or many at a time
  const bulk = async (items: ListingRow[], action: 'remove' | 'clear_flag') => {
    const what = items.length === 1 ? `"${items[0].title}"` : `${items.length} items`;
    let reason: string | null = null;
    if (action === 'remove') {
      reason = await ask({
        title: `Take down ${what}?`,
        body: items.length === 1 ? 'The seller is told. You can put it back later.' : 'Each seller is told. You can put items back one by one later.',
        field: 'required', presets: REMOVE_REASONS, confirmLabel: 'Take down', danger: true,
      });
      if (reason === null) return;
    }
    setBusy(true);
    const { data, error: rpcError } = await supabase.rpc('admin_bulk_listings', { p_ids: items.map((l) => l.id), p_action: action, p_reason: reason });
    setBusy(false);
    if (rpcError) {
      showToast(adminError(rpcError, "That didn't work. Please try again."), 'error');
      return;
    }
    const done = Number(data);
    const skipped = items.length - done;
    showToast(
      `${done} ${done === 1 ? 'item' : 'items'} ${action === 'remove' ? 'taken down' : 'marked as fine'}${skipped > 0 ? `, ${skipped} skipped because something changed` : ''}`,
      done > 0 ? 'success' : 'info'
    );
    changed();
  };

  const restore = async (l: ListingRow) => {
    const reason = await ask({ title: `Put "${l.title}" back up?`, body: 'The seller is told.', field: 'optional', presets: RESTORE_REASONS, confirmLabel: 'Put back' });
    if (reason === null) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('admin_restore_listing', { p_listing: l.id, p_reason: reason || null });
    setBusy(false);
    if (rpcError) showToast(adminError(rpcError, "That didn't work. Please try again."), 'error');
    else {
      showToast('Item is back up', 'success');
      changed();
    }
  };

  const toggle = (id: string) => setChosen((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const activeRows = rows.filter((l) => l.status === 'active');
  const chosenRows = rows.filter((l) => chosen.has(l.id));
  const allChosen = activeRows.length > 0 && chosen.size === activeRows.length;

  return (
    <section aria-label="Listings">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={query} onSearch={onSearch} placeholder="Search by title or seller" label="Search listings" />
        <select aria-label="Category" value={category} onChange={(e) => setParams({ category: e.target.value, page: null })} className="input-field w-auto min-w-0 max-w-full py-2 pr-8 text-sm">
          {CATEGORIES.map((c) => <option key={c} value={c}>{c || 'All categories'}</option>)}
        </select>
        <SortSelect value={sort} options={SORTS} onChange={(s) => setParams({ sort: s === 'newest' ? null : s, page: null })} />
      </div>
      <div className="mb-5">
        <FilterChips options={FILTERS} value={filter} counts={counts} onChange={(f) => setParams({ filter: f === 'all' ? null : f, page: null })} />
      </div>

      {error ? (
        <p className="glass-card p-8 text-center text-red-700 dark:text-red-300" role="alert">{error}</p>
      ) : (
        <div className={`glass-card overflow-x-auto rounded-lg ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
              <tr>
                <th className="w-10 py-3 pl-4">
                  <input type="checkbox" aria-label="Choose every active item on this page" checked={allChosen} disabled={activeRows.length === 0}
                    onChange={() => setChosen(allChosen ? new Set() : new Set(activeRows.map((l) => l.id)))} className="h-4 w-4 accent-emerald-600" />
                </th>
                <th className="px-3 py-3 font-medium">Item</th>
                <th className="hidden px-3 py-3 font-medium md:table-cell">Seller</th>
                <th className="hidden px-3 py-3 font-medium sm:table-cell">Price</th>
                <th className="hidden px-3 py-3 font-medium sm:table-cell">Offers</th>
                <th className="hidden px-3 py-3 font-medium lg:table-cell">Posted</th>
                <th className="px-3 py-3 pr-4 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rows.length === 0 && !loading && (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-600 dark:text-slate-400">No listings match.</td></tr>
              )}
              {rows.map((l) => (
                <tr key={l.id} className={chosen.has(l.id) ? 'bg-emerald-50 dark:bg-emerald-500/5' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}>
                  <td className="py-3 pl-4 align-top">
                    <input type="checkbox" aria-label={`Choose ${l.title}`} disabled={l.status !== 'active'} checked={chosen.has(l.id)} onChange={() => toggle(l.id)} className="mt-0.5 h-4 w-4 accent-emerald-600 disabled:opacity-30" />
                  </td>
                  <td className="max-w-[22rem] px-3 py-3">
                    <div className="flex items-start gap-3">
                      <Thumb src={l.photo} />
                      <div className="min-w-0">
                        <button type="button" onClick={() => setParams({ item: l.id })} className="break-words text-left font-medium text-slate-900 dark:text-slate-100 hover:underline">{l.title}</button>
                        <div className="text-xs text-slate-500">{l.category}<span className="sm:hidden"> · {formatPrice(Number(l.asking_price))}</span></div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className={STATUS_BADGE[l.status]}>{l.status}</span>
                          {l.removed_reason && <span className="text-xs text-slate-500">{REASON_LABEL[l.removed_reason]}</span>}
                          {l.flagged && l.status === 'active' && <span className="badge-warning">{l.flagged_words.length > 0 ? `mentions ${l.flagged_words.join(', ')}` : 'flagged'}</span>}
                          {l.reports_waiting > 0 && <Link href={`/admin/reports?q=${encodeURIComponent(l.title)}`} className="badge-danger hover:underline">{l.reports_waiting} report{l.reports_waiting === 1 ? '' : 's'}</Link>}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-3 py-3 md:table-cell">
                    <Link href={`/admin/users/${l.seller_id}`} className="text-slate-700 dark:text-slate-300 hover:underline">{l.seller_name ?? 'Deleted account'}</Link>
                  </td>
                  <td className="hidden px-3 py-3 text-slate-700 dark:text-slate-300 sm:table-cell">{formatPrice(Number(l.asking_price))}</td>
                  <td className="hidden px-3 py-3 text-slate-600 dark:text-slate-400 sm:table-cell">{l.offers}</td>
                  <td className="hidden whitespace-nowrap px-3 py-3 text-slate-500 lg:table-cell">{formatDate(l.created_at)}</td>
                  <td className="px-3 py-3 pr-4">
                    <div className="flex flex-col items-end gap-1.5 md:flex-row md:justify-end">
                      {l.status === 'active' && l.flagged && (
                        <button type="button" disabled={busy} onClick={() => bulk([l], 'clear_flag')} className="btn-secondary px-2.5 py-1 text-xs">It&apos;s fine</button>
                      )}
                      {l.status === 'active' && (
                        <button type="button" disabled={busy} onClick={() => bulk([l], 'remove')} className="btn-danger whitespace-nowrap px-2.5 py-1 text-xs">Take down</button>
                      )}
                      {l.status === 'removed' && l.removed_reason === 'admin' && (
                        <button type="button" disabled={busy} onClick={() => restore(l)} className="btn-secondary whitespace-nowrap px-2.5 py-1 text-xs">Put back</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => setParams({ page: p })} disabled={loading} />
      <SelectionBar count={chosen.size} noun="item" onClear={() => setChosen(new Set())}>
        {chosenRows.some((l) => l.flagged) && (
          <button type="button" disabled={busy} onClick={() => bulk(chosenRows.filter((l) => l.flagged), 'clear_flag')} className="btn-secondary px-3 py-1.5 text-sm">Mark flagged ones as fine</button>
        )}
        <button type="button" disabled={busy} onClick={() => bulk(chosenRows, 'remove')} className="btn-danger px-3 py-1.5 text-sm">Take down</button>
      </SelectionBar>
      {openItem && <ListingPanel key={openItem} id={openItem} onClose={closePanel} onChanged={changed} />}
      {dialog}
    </section>
  );
}
