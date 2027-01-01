'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import {
  BAN_REASONS, MESSAGE_TEMPLATES, PAGE_SIZE, RESET_REASONS, adminError, formatDate, timeAgo,
  type Counts, type UserFilter,
} from '@/lib/admin';
import { FilterChips, Pager, SelectionBar, SortSelect } from '@/components/admin/ui';
import { useActionDialog } from '@/components/admin/ActionDialog';
import SearchInput from '@/components/admin/SearchInput';
import { oneOf, pageNumber, useListParams, useNow } from '@/components/admin/hooks';

type UserRow = {
  id: string;
  name: string;
  email: string;
  year_of_study: number | null;
  branch_course: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  banned: boolean;
  warning_count: number;
  is_admin: boolean;
  rating_avg: number | string | null;
  active_listings: number;
  items_sold: number;
  offers_made: number;
  reports_against: number;
  reports_waiting: number;
  total_count: number;
};

const FILTERS: { value: UserFilter; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'new', label: 'New this week' },
  { value: 'reported', label: 'Report waiting' },
  { value: 'warned', label: 'Warned' },
  { value: 'banned', label: 'Banned' },
  { value: 'inactive', label: 'Away 30+ days' },
  { value: 'admins', label: 'Admins' },
];

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'last_seen', label: 'Last seen' },
  { value: 'reports', label: 'Most reported' },
  { value: 'listings', label: 'Most listings' },
  { value: 'name', label: 'Name' },
] as const;

const FILTER_VALUES = FILTERS.map((f) => f.value);
const SORT_VALUES = SORTS.map((s) => s.value);
const rowButton = 'rounded-md border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50';

export default function UsersTable() {
  const router = useRouter();
  const now = useNow();
  const { showToast } = useToast();
  const { ask, dialog } = useActionDialog();
  const [supabase] = useState(() => createClient());
  const [params, setParams] = useListParams();
  const query = params.get('q') ?? '';
  const filter = oneOf(params.get('filter'), FILTER_VALUES);
  const sort = oneOf(params.get('sort'), SORT_VALUES);
  const page = pageNumber(params.get('page'));

  const [rows, setRows] = useState<UserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Counts['users'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    const id = ++requestId.current;
    async function load() {
      setLoading(true);
      const [list, numbers] = await Promise.all([
        supabase.rpc('admin_list_users', { p_search: query, p_filter: filter, p_sort: sort, p_limit: PAGE_SIZE, p_offset: page * PAGE_SIZE }),
        supabase.rpc('admin_counts'),
      ]);
      if (id !== requestId.current) return;
      if (list.error) setError(adminError(list.error, "Couldn't load users."));
      else {
        const data = (list.data as UserRow[] | null) ?? [];
        setRows(data);
        setTotal(data.length > 0 ? Number(data[0].total_count) : 0);
        setError(null);
      }
      if (!numbers.error) setCounts((numbers.data as Counts).users);
      setChosen(new Set());
      setLoading(false);
    }
    load();
  }, [supabase, query, filter, sort, page, reloadKey]);

  const onSearch = useCallback((q: string) => setParams({ q, page: null }), [setParams]);

  const run = async (call: PromiseLike<{ error: unknown }>, done: string) => {
    setBusy(true);
    const { error: rpcError } = await call;
    setBusy(false);
    if (rpcError) {
      showToast(adminError(rpcError, "That didn't work. Please try again."), 'error');
      return;
    }
    showToast(done, 'success');
    setReloadKey((k) => k + 1);
    router.refresh();
  };

  const message = async (people: UserRow[]) => {
    const who = people.length === 1 ? people[0].name : `${people.length} students`;
    const text = await ask({
      title: `Message ${who}`,
      body: 'It shows up in their notifications, from "the GoodsMandi team". They can\'t reply to it.',
      field: 'required', fieldLabel: 'Message', maxLength: 1000, presets: MESSAGE_TEMPLATES, confirmLabel: 'Send',
    });
    if (text === null) return;
    await run(supabase.rpc('admin_message_users', { p_users: people.map((u) => u.id), p_message: text }), `Message sent to ${who}`);
  };

  const ban = async (u: UserRow) => {
    const reason = await ask(u.banned ? {
      title: `Lift the ban on ${u.name}?`, body: 'The listings that the ban took down come back.',
      field: 'optional', presets: ['Appeal accepted', 'Banned by mistake'], confirmLabel: 'Lift ban',
    } : {
      title: `Ban ${u.name}?`, body: "Their listings are taken down, and they can't list, offer, chat, rate or report. You can lift the ban later.",
      field: 'required', presets: BAN_REASONS, confirmLabel: 'Ban', danger: true,
    });
    if (reason === null) return;
    await run(supabase.rpc('admin_set_ban', { target: u.id, ban: !u.banned, reason: reason || null }), u.banned ? 'Ban lifted' : `${u.name} is banned`);
  };

  const resetWarnings = async (u: UserRow) => {
    const reason = await ask({ title: `Reset ${u.name}'s warnings to 0?`, field: 'optional', presets: RESET_REASONS, confirmLabel: 'Reset' });
    if (reason === null) return;
    await run(supabase.rpc('admin_reset_warnings', { target: u.id, reason: reason || null }), `${u.name}'s warnings are back to 0`);
  };

  const toggle = (id: string) => setChosen((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const allChosen = rows.length > 0 && chosen.size === rows.length;

  return (
    <section aria-label="Users">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={query} onSearch={onSearch} placeholder="Search by name or college email" label="Search users" />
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
                  <input type="checkbox" aria-label="Choose everyone on this page" checked={allChosen}
                    onChange={() => setChosen(allChosen ? new Set() : new Set(rows.map((u) => u.id)))} className="h-4 w-4 accent-emerald-600" />
                </th>
                <th className="px-3 py-3 font-medium">Student</th>
                <th className="hidden px-3 py-3 font-medium lg:table-cell">Joined</th>
                <th className="hidden px-3 py-3 font-medium md:table-cell">Last seen</th>
                <th className="hidden px-3 py-3 font-medium sm:table-cell">Listings</th>
                <th className="hidden px-3 py-3 font-medium lg:table-cell">Offers</th>
                <th className="hidden px-3 py-3 font-medium sm:table-cell">Reports</th>
                <th className="px-3 py-3 pr-4 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rows.length === 0 && !loading && (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-600 dark:text-slate-400">No one matches.</td></tr>
              )}
              {rows.map((u) => (
                <tr key={u.id} className={chosen.has(u.id) ? 'bg-emerald-50 dark:bg-emerald-500/5' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}>
                  <td className="py-3 pl-4 align-top">
                    <input type="checkbox" aria-label={`Choose ${u.name}`} checked={chosen.has(u.id)} onChange={() => toggle(u.id)} className="mt-0.5 h-4 w-4 accent-emerald-600" />
                  </td>
                  <td className="max-w-[18rem] px-3 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link href={`/admin/users/${u.id}`} className="break-words font-medium text-slate-900 dark:text-slate-100 hover:underline">{u.name}</Link>
                      {u.is_admin && <span className="badge-info">Admin</span>}
                      {u.banned && <span className="badge-danger">Banned</span>}
                      {u.warning_count > 0 && <span className="badge-warning">{u.warning_count}/3 warnings</span>}
                    </div>
                    <div className="break-all text-xs text-slate-500">{u.email}</div>
                    <div className="text-xs text-slate-500">{[u.year_of_study && `Year ${u.year_of_study}`, u.branch_course].filter(Boolean).join(', ')}</div>
                  </td>
                  <td className="hidden whitespace-nowrap px-3 py-3 text-slate-600 dark:text-slate-400 lg:table-cell">{formatDate(u.created_at)}</td>
                  <td className="hidden whitespace-nowrap px-3 py-3 text-slate-600 dark:text-slate-400 md:table-cell">{u.last_sign_in_at ? timeAgo(u.last_sign_in_at, now) : 'Never'}</td>
                  <td className="hidden px-3 py-3 text-slate-700 dark:text-slate-300 sm:table-cell">{u.active_listings} active, {u.items_sold} sold</td>
                  <td className="hidden px-3 py-3 text-slate-700 dark:text-slate-300 lg:table-cell">{u.offers_made}</td>
                  <td className="hidden px-3 py-3 sm:table-cell">
                    {u.reports_waiting > 0 ? (
                      <Link href={`/admin/reports?q=${encodeURIComponent(u.name)}`} className="text-amber-700 dark:text-amber-300 hover:underline">{u.reports_waiting} waiting</Link>
                    ) : (
                      <span className="text-slate-600 dark:text-slate-400">{u.reports_against}</span>
                    )}
                  </td>
                  <td className="px-3 py-3 pr-4">
                    <div className="flex flex-col items-end gap-1.5 md:flex-row md:justify-end">
                      <button type="button" disabled={busy} onClick={() => message([u])} className={rowButton}>Message</button>
                      {u.warning_count > 0 && <button type="button" disabled={busy} onClick={() => resetWarnings(u)} className={rowButton}>Reset</button>}
                      {!u.is_admin && <button type="button" disabled={busy} onClick={() => ban(u)} className={rowButton}>{u.banned ? 'Lift ban' : 'Ban'}</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => setParams({ page: p })} disabled={loading} />
      <SelectionBar count={chosen.size} noun="student" onClear={() => setChosen(new Set())}>
        <button type="button" disabled={busy} onClick={() => message(rows.filter((u) => chosen.has(u.id)))} className="btn-primary px-3 py-1.5 text-sm">Message them</button>
      </SelectionBar>
      {dialog}
    </section>
  );
}
