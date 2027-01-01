'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { actionLabel, adminError, formatDateTime, type Counts } from '@/lib/admin';
import { FilterChips, Pager } from '@/components/admin/ui';
import SearchInput from '@/components/admin/SearchInput';
import { oneOf, pageNumber, useListParams } from '@/components/admin/hooks';

type Group = 'all' | 'reports' | 'people' | 'listings' | 'privacy' | 'admins';

type Entry = {
  id: string;
  action: string;
  reason: string | null;
  created_at: string;
  admin_name: string | null;
  target_user_id: string | null;
  target_name: string | null;
  target_listing_id: string | null;
  listing_title: string | null;
  target_report_id: string | null;
  total_count: number;
};

const PAGE = 50;
const EXPORT_LIMIT = 1000;

const GROUPS: { value: Group; label: string }[] = [
  { value: 'all', label: 'Everything' },
  { value: 'reports', label: 'Report decisions' },
  { value: 'people', label: 'Bans, warnings, messages and notes' },
  { value: 'listings', label: 'Listings' },
  { value: 'privacy', label: 'Privacy and incidents' },
  { value: 'admins', label: 'Admin rights' },
];
const GROUP_VALUES = GROUPS.map((g) => g.value);

const ACTIONS: Record<Exclude<Group, 'all'>, string[]> = {
  reports: ['report_confirmed', 'report_dismissed', 'report_reopened'],
  people: ['ban', 'unban', 'reset_warnings', 'send_message', 'note'],
  listings: ['remove_listing', 'restore_listing', 'clear_flag'],
  privacy: ['privacy_request_open', 'privacy_request_in_progress', 'privacy_request_resolved', 'privacy_request_rejected', 'incident_logged', 'incident_updated'],
  admins: ['grant_admin', 'revoke_admin'],
};

const day = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '');

// Spreadsheets run cells that start with = + - or @ as formulas, so those get a quote in front
const cell = (value: string | null) => {
  const text = value ?? '';
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

export default function ActivityLog() {
  const { showToast } = useToast();
  const [supabase] = useState(() => createClient());
  const [params, setParams] = useListParams();
  const query = params.get('q') ?? '';
  const group = oneOf(params.get('group'), GROUP_VALUES);
  const admin = params.get('admin') ?? '';
  const from = day(params.get('from'));
  const to = day(params.get('to'));
  const page = pageNumber(params.get('page'));

  const [entries, setEntries] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [admins, setAdmins] = useState<Counts['admins']>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const fetchEntries = useCallback((limit: number, offset: number) => supabase.rpc('admin_activity', {
    p_actions: group === 'all' ? null : ACTIONS[group], p_search: query, p_admin: admin || null,
    p_from: from || null, p_to: to || null, p_limit: limit, p_offset: offset,
  }), [supabase, group, query, admin, from, to]);

  useEffect(() => {
    const id = ++requestId.current;
    async function load() {
      setLoading(true);
      const { data, error: rpcError } = await fetchEntries(PAGE, page * PAGE);
      if (id !== requestId.current) return;
      if (rpcError) setError(adminError(rpcError, "Couldn't load the activity log."));
      else {
        const list = (data as Entry[] | null) ?? [];
        setEntries(list);
        setTotal(list.length > 0 ? Number(list[0].total_count) : 0);
        setError(null);
      }
      setLoading(false);
    }
    load();
  }, [fetchEntries, page]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.rpc('admin_counts');
      if (!cancelled && data) setAdmins((data as Counts).admins);
    })();
    return () => { cancelled = true; };
  }, [supabase]);

  const onSearch = useCallback((q: string) => setParams({ q, page: null }), [setParams]);

  const exportCsv = async () => {
    setExporting(true);
    const { data, error: rpcError } = await fetchEntries(EXPORT_LIMIT, 0);
    setExporting(false);
    if (rpcError) {
      showToast(adminError(rpcError, "Couldn't make the file. Please try again."), 'error');
      return;
    }
    const list = (data as Entry[] | null) ?? [];
    const lines = [
      ['When', 'Admin', 'Action', 'Student', 'Item', 'Reason'].map(cell).join(','),
      ...list.map((e) => [formatDateTime(e.created_at), e.admin_name, actionLabel(e.action), e.target_name, e.listing_title, e.reason].map(cell).join(',')),
    ];
    // The mark at the start makes Excel read names in Hindi and other scripts correctly
    const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'goodsmandi-admin-activity.csv';
    a.click();
    URL.revokeObjectURL(url);
    if (total > EXPORT_LIMIT) showToast(`The file has the latest ${EXPORT_LIMIT} entries. Choose dates to get older ones.`, 'info');
  };

  const filtered = !!(query || admin || from || to || group !== 'all');

  return (
    <section aria-label="Activity">
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">Everything admins have done, newest first. Nobody can edit this list.</p>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SearchInput value={query} onSearch={onSearch} placeholder="Search by person, item or reason" label="Search the activity log" />
        <select aria-label="Admin" value={admin} onChange={(e) => setParams({ admin: e.target.value, page: null })} className="input-field w-auto py-2 pr-8 text-sm">
          <option value="">Every admin</option>
          {admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <label className="text-xs text-slate-600 dark:text-slate-400">From
          <input type="date" value={from} max={to || undefined} onChange={(e) => setParams({ from: e.target.value, page: null })} className="input-field mt-0.5 block w-auto py-1.5 text-sm" />
        </label>
        <label className="text-xs text-slate-600 dark:text-slate-400">To
          <input type="date" value={to} min={from || undefined} onChange={(e) => setParams({ to: e.target.value, page: null })} className="input-field mt-0.5 block w-auto py-1.5 text-sm" />
        </label>
        <button type="button" onClick={exportCsv} disabled={exporting || total === 0} className="btn-secondary px-3 py-2 text-sm">{exporting ? 'Preparing...' : 'Download for Excel'}</button>
      </div>
      <div className="mb-5">
        <FilterChips options={GROUPS} value={group} onChange={(g) => setParams({ group: g === 'all' ? null : g, page: null })} />
      </div>

      {error ? (
        <p className="glass-card p-8 text-center text-red-700 dark:text-red-300" role="alert">{error}</p>
      ) : (
        <ul className={`glass-card divide-y divide-slate-200 dark:divide-slate-800 rounded-lg ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {entries.length === 0 && !loading && <li className="p-8 text-center text-slate-600 dark:text-slate-400">{filtered ? 'Nothing matches.' : 'Nothing here yet.'}</li>}
          {entries.map((e) => (
            <li key={e.id} className="px-5 py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 text-slate-600 [overflow-wrap:anywhere] dark:text-slate-400">
                  <span className="font-medium text-slate-900 dark:text-slate-100">{e.admin_name ?? 'An admin'}</span>
                  {' · '}
                  {e.target_report_id && e.action.startsWith('report_')
                    ? <Link href={`/admin/reports?id=${e.target_report_id}`} className="text-emerald-600 dark:text-emerald-400 hover:underline">{actionLabel(e.action)}</Link>
                    : actionLabel(e.action)}
                  {e.target_user_id && <> · <Link href={`/admin/users/${e.target_user_id}`} className="text-emerald-600 dark:text-emerald-400 hover:underline">{e.target_name ?? 'a student'}</Link></>}
                  {e.target_listing_id && e.listing_title && <> · <Link href={`/admin/listings?item=${e.target_listing_id}`} className="text-emerald-600 dark:text-emerald-400 hover:underline">{e.listing_title}</Link></>}
                </span>
                <span className="text-xs text-slate-500">{formatDateTime(e.created_at)}</span>
              </div>
              {e.reason && <p className="mt-0.5 whitespace-pre-wrap break-words text-slate-600 dark:text-slate-400">{e.reason}</p>}
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} pageSize={PAGE} total={total} onPage={(p) => setParams({ page: p })} disabled={loading} />
    </section>
  );
}
