'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { REPORT_CATEGORIES } from '@/lib/constants';
import { MESSAGE_TEMPLATES, adminError, formatDateTime, timeAgo, type Counts, type ReportStatus } from '@/lib/admin';
import { DueTag, FilterChips, Pager, Thumb } from '@/components/admin/ui';
import { useActionDialog } from '@/components/admin/ActionDialog';
import ReportEvidence, { type ReportChatMessage } from '@/components/admin/ReportEvidence';
import SearchInput from '@/components/admin/SearchInput';
import { oneOf, pageNumber, useListParams, useNow } from '@/components/admin/hooks';

type Report = {
  id: string;
  category: string;
  description: string;
  status: ReportStatus;
  created_at: string;
  due_at: string;
  from_chat: boolean;
  about_message: boolean;
  evidence_paths: string[];
  chat_context: ReportChatMessage[] | null;
  reported_user_id: string;
  reported_name: string;
  reported_warnings: number;
  reported_banned: boolean;
  reported_confirmed: number;
  reported_waiting: number;
  reporter_id: string | null;
  reporter_name: string | null;
  reporter_total: number;
  reporter_dismissed: number;
  listing_id: string | null;
  listing_title: string | null;
  listing_status: string | null;
  listing_photo: string | null;
  listing_is_theirs: boolean;
  decided_at: string | null;
  decided_by: string | null;
  decision_note: string | null;
  total_count: number;
};

const TABS: { value: ReportStatus; label: string }[] = [
  { value: 'pending', label: 'Waiting' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'dismissed', label: 'Dismissed' },
];
const TAB_VALUES = TABS.map((t) => t.value);
const CATEGORIES = ['', ...REPORT_CATEGORIES];
const PAGE = 25;
const box = 'rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/40';

export default function ReportsQueue() {
  const router = useRouter();
  const now = useNow();
  const { showToast } = useToast();
  const { ask, dialog } = useActionDialog();
  const [supabase] = useState(() => createClient());
  const [params, setParams] = useListParams();
  const query = params.get('q') ?? '';
  const tab = oneOf(params.get('status'), TAB_VALUES);
  const category = oneOf(params.get('category'), CATEGORIES);
  const page = pageNumber(params.get('page'));
  const openId = params.get('id');

  const [rows, setRows] = useState<Report[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Counts['reports'] | null>(null);
  // A report opened by a link that isn't in the list on screen (another tab, another page)
  const [linked, setLinked] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    const id = ++requestId.current;
    async function load() {
      setLoading(true);
      const [list, numbers] = await Promise.all([
        supabase.rpc('admin_list_reports', { p_status: tab, p_search: query, p_category: category || null, p_limit: PAGE, p_offset: page * PAGE }),
        supabase.rpc('admin_counts'),
      ]);
      if (id !== requestId.current) return;
      if (list.error) setError(adminError(list.error, "Couldn't load reports."));
      else {
        const data = (list.data as Report[] | null) ?? [];
        setRows(data);
        setTotal(data.length > 0 ? Number(data[0].total_count) : 0);
        setError(null);
      }
      if (!numbers.error) setCounts((numbers.data as Counts).reports);
      setLoading(false);
    }
    load();
  }, [supabase, tab, query, category, page, reloadKey]);

  const inList = rows.some((r) => r.id === openId);
  useEffect(() => {
    if (!openId || loading || inList) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.rpc('admin_list_reports', { p_id: openId });
      if (!cancelled) setLinked((data as Report[] | null)?.[0] ?? null);
    })();
    return () => { cancelled = true; };
  }, [supabase, openId, loading, inList, reloadKey]);

  const opened = rows.find((r) => r.id === openId) ?? (openId && linked?.id === openId ? linked : null);
  // On a wide screen the first report is open from the start. On a phone the list comes first.
  const current = opened ?? (openId ? null : rows[0] ?? null);

  const onSearch = useCallback((q: string) => setParams({ q, page: null, id: null }), [setParams]);

  const refresh = () => {
    setReloadKey((k) => k + 1);
    router.refresh();
  };

  const decide = async (report: Report, decision: 'confirmed' | 'dismissed', note: string, removeListing: boolean, ban: boolean) => {
    setBusy(true);
    const { data, error: rpcError } = await supabase.rpc('admin_decide_report', {
      p_report: report.id, p_decision: decision, p_note: note.trim() || null, p_remove_listing: removeListing, p_ban: ban,
    });
    setBusy(false);
    if (rpcError) {
      showToast(adminError(rpcError, "That didn't work. Please try again."), 'error');
      refresh();
      return;
    }
    const result = data as { warning_count: number; banned: boolean; listing_removed: boolean };
    showToast(
      decision === 'dismissed'
        ? 'Report dismissed'
        : [`${report.reported_name} now has ${result.warning_count}/3 warnings`, result.banned && 'and is banned', result.listing_removed && 'and the item is down'].filter(Boolean).join(', '),
      'success'
    );
    // Straight on to the next waiting report
    const index = rows.findIndex((r) => r.id === report.id);
    const next = rows[index + 1] ?? rows[index - 1];
    setRows((prev) => prev.filter((r) => r.id !== report.id));
    setParams({ id: openId && next ? next.id : null });
    refresh();
  };

  const reopen = async (report: Report) => {
    const reason = await ask({
      title: 'Put this report back in the queue?',
      body: report.status === 'confirmed'
        ? 'Their warning from this report is taken back. If they were banned or an item was taken down, undo that separately on their page.'
        : 'It will wait for a new decision.',
      field: 'optional', presets: ['Decided by mistake', 'New information'], confirmLabel: 'Reopen',
    });
    if (reason === null) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('admin_reopen_report', { p_report: report.id, p_reason: reason || null });
    setBusy(false);
    if (rpcError) showToast(adminError(rpcError, "That didn't work. Please try again."), 'error');
    else {
      showToast('The report is waiting again', 'success');
      setLinked(null);
      setParams({ status: null, page: null, id: report.id });
      refresh();
    }
  };

  const message = async (report: Report, to: 'reported' | 'reporter') => {
    const target = to === 'reported' ? report.reported_user_id : report.reporter_id;
    const name = to === 'reported' ? report.reported_name : report.reporter_name;
    if (!target) return;
    const text = await ask({
      title: `Message ${name}`,
      body: to === 'reported'
        ? "It shows up in their notifications, from \"the GoodsMandi team\". Don't say who reported them. This is not a warning."
        : 'It shows up in their notifications, from "the GoodsMandi team". They can\'t reply to it.',
      field: 'required', fieldLabel: 'Message', maxLength: 1000, confirmLabel: 'Send',
      presets: to === 'reported' ? MESSAGE_TEMPLATES : ['Thank you for your report. We are looking into it.', 'Thank you. We have dealt with your report.'],
    });
    if (text === null) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('admin_send_message', {
      p_target: target, p_message: text, p_listing: to === 'reported' && report.listing_is_theirs ? report.listing_id : null,
    });
    setBusy(false);
    showToast(rpcError ? adminError(rpcError, "Couldn't send the message. Please try again.") : `Message sent to ${name}`, rpcError ? 'error' : 'success');
  };

  return (
    <section aria-label="Reports">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={query} onSearch={onSearch} placeholder="Search by person, item or words in the report" label="Search reports" />
        <select aria-label="Reason" value={category} onChange={(e) => setParams({ category: e.target.value, page: null, id: null })} className="input-field w-auto py-2 pr-8 text-sm">
          {CATEGORIES.map((c) => <option key={c} value={c}>{c || 'All reasons'}</option>)}
        </select>
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <FilterChips options={TABS} value={tab} counts={counts} onChange={(t) => setParams({ status: t === 'pending' ? null : t, page: null, id: null })} />
        {!!counts?.overdue && <span className="text-sm font-medium text-red-700 dark:text-red-300">{counts.overdue} past the deadline</span>}
      </div>

      {error ? (
        <p className="glass-card p-8 text-center text-red-700 dark:text-red-300" role="alert">{error}</p>
      ) : rows.length === 0 && !current ? (
        loading || openId ? (
          <div className="glass-card skeleton h-48" aria-busy="true" />
        ) : (
          <p className="glass-card p-10 text-center text-slate-600 dark:text-slate-400">
            {query || category ? 'No reports match.' : tab === 'pending' ? 'No reports are waiting.' : `No ${tab} reports yet.`}
          </p>
        )
      ) : (
        <div className="lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start lg:gap-5">
          <div className={opened ? 'hidden lg:block' : ''}>
            <ul className={`glass-card divide-y divide-slate-200 overflow-hidden dark:divide-slate-800 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setParams({ id: r.id })}
                    aria-current={current?.id === r.id ? 'true' : undefined}
                    className={`block w-full border-l-4 px-4 py-3 text-left ${current?.id === r.id ? 'border-l-transparent lg:border-l-emerald-500 lg:bg-emerald-50 dark:lg:bg-emerald-500/5' : 'border-l-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40'}`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{r.category}</span>
                      {r.status === 'pending' ? <DueTag due={r.due_at} now={now} /> : <span className="text-xs text-slate-500">{timeAgo(r.decided_at ?? r.created_at, now)}</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-sm text-slate-700 dark:text-slate-300">{r.reported_name}{r.reported_waiting > 0 && r.status === 'pending' ? ` · ${r.reported_waiting + 1} waiting` : ''}</span>
                    <span className="block truncate text-xs text-slate-500">{r.description || r.listing_title || 'No description'}</span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={PAGE} total={total} onPage={(p) => setParams({ page: p, id: null })} disabled={loading} />
          </div>

          {current ? (
            <div className={opened ? '' : 'hidden lg:block'}>
              <button type="button" onClick={() => setParams({ id: null })} className="btn-ghost mb-3 px-2 py-1 text-sm lg:hidden">Back to the list</button>
              <ReportView key={current.id} report={current} now={now} busy={busy} onDecide={decide} onReopen={reopen} onMessage={message} />
            </div>
          ) : (
            <p className="glass-card p-10 text-center text-slate-600 dark:text-slate-400" aria-live="polite">Opening the report...</p>
          )}
        </div>
      )}
      {dialog}
    </section>
  );
}

function ReportView({ report: r, now, busy, onDecide, onReopen, onMessage }: {
  report: Report;
  now: number;
  busy: boolean;
  onDecide: (report: Report, decision: 'confirmed' | 'dismissed', note: string, removeListing: boolean, ban: boolean) => void;
  onReopen: (report: Report) => void;
  onMessage: (report: Report, to: 'reported' | 'reporter') => void;
}) {
  const [note, setNote] = useState('');
  const [removeListing, setRemoveListing] = useState(false);
  const [ban, setBan] = useState(false);
  const canRemove = r.listing_is_theirs && r.listing_status === 'active';
  const warningsAfter = r.reported_warnings + 1;
  const link = 'font-medium text-emerald-700 dark:text-emerald-400 hover:underline';

  return (
    <article className="glass-card space-y-5 p-5" aria-label={`Report: ${r.category}`}>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-1 text-xl font-semibold text-slate-900 dark:text-white">{r.category}</h2>
        {r.status === 'pending' ? <DueTag due={r.due_at} now={now} /> : <span className={r.status === 'confirmed' ? 'badge-danger' : 'badge-neutral'}>{r.status}</span>}
        {(r.about_message || r.from_chat) && <span className="badge-neutral">{r.about_message ? 'Chat message' : 'Whole chat'}</span>}
        <span className="text-sm text-slate-500">{formatDateTime(r.created_at)}</span>
      </header>

      {r.description && <p className="whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">{r.description}</p>}

      <ReportEvidence chatContext={r.chat_context} evidencePaths={r.evidence_paths} reporterName={r.reporter_name ?? 'Reporter'} reportedName={r.reported_name} />

      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div className={box}>
          <p className="text-xs text-slate-500">Reported</p>
          <Link href={`/admin/users/${r.reported_user_id}`} className={link}>{r.reported_name}</Link>
          <p className="mt-1 text-slate-700 dark:text-slate-300">
            {r.reported_banned ? 'Banned' : `${r.reported_warnings}/3 warnings`} · {r.reported_confirmed} confirmed before
            {r.reported_waiting > 0 && ` · ${r.reported_waiting} more waiting`}
          </p>
          <button type="button" disabled={busy} onClick={() => onMessage(r, 'reported')} className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50">Send a message</button>
        </div>
        <div className={box}>
          <p className="text-xs text-slate-500">Reported by</p>
          {r.reporter_id ? <Link href={`/admin/users/${r.reporter_id}`} className={link}>{r.reporter_name}</Link> : <span className="text-slate-700 dark:text-slate-300">A deleted account</span>}
          {r.reporter_id && (
            <>
              <p className="mt-1 text-slate-700 dark:text-slate-300">{r.reporter_total} {r.reporter_total === 1 ? 'report' : 'reports'} sent · {r.reporter_dismissed} dismissed</p>
              <button type="button" disabled={busy} onClick={() => onMessage(r, 'reporter')} className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50">Send a message</button>
            </>
          )}
        </div>
        {r.listing_id && (
          <div className={`${box} flex items-center gap-3 sm:col-span-2`}>
            <Thumb src={r.listing_photo} />
            <div className="min-w-0">
              <Link href={`/admin/listings?item=${r.listing_id}`} className={`${link} break-words`}>{r.listing_title}</Link>
              <p className="text-xs text-slate-500">{r.listing_status} · {r.listing_is_theirs ? "the reported person's item" : 'not their item, they were the buyer'}</p>
            </div>
          </div>
        )}
      </div>

      {r.status === 'pending' ? (
        <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
          <label htmlFor={`note-${r.id}`} className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">Why <span className="font-normal text-slate-500">(optional, only admins see it)</span></label>
          <input id={`note-${r.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="input-field py-2 text-sm" placeholder="For example: the chat shows they asked for payment in advance" />
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700 dark:text-slate-300">
            {canRemove && (
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={removeListing} onChange={(e) => setRemoveListing(e.target.checked)} className="h-4 w-4 accent-emerald-600" /> Also take the item down
              </label>
            )}
            {!r.reported_banned && warningsAfter < 3 && (
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={ban} onChange={(e) => setBan(e.target.checked)} className="h-4 w-4 accent-emerald-600" /> Also ban them now
              </label>
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => onDecide(r, 'confirmed', note, removeListing && canRemove, ban)} className="btn-danger disabled:cursor-not-allowed disabled:opacity-50">
              {ban ? 'Confirm and ban' : 'Confirm and warn'}
            </button>
            <button type="button" disabled={busy || removeListing || ban} onClick={() => onDecide(r, 'dismissed', note, false, false)} className="btn-secondary">Dismiss</button>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            {r.reported_banned
              ? 'They are already banned. Confirming still counts as a warning.'
              : warningsAfter >= 3
                ? 'Confirming gives their third warning, which bans them automatically.'
                : `Confirming gives warning ${warningsAfter} of 3.`}
            {' '}The reporter is told that it was reviewed. You can reopen a decision later.
          </p>
        </div>
      ) : (
        <div className="border-t border-slate-200 pt-5 text-sm dark:border-slate-800">
          <p className="text-slate-700 dark:text-slate-300">
            {r.decided_at
              ? <>{r.status === 'confirmed' ? 'Confirmed' : 'Dismissed'} by {r.decided_by ?? 'an admin'} on {formatDateTime(r.decided_at)}.</>
              : `${r.status === 'confirmed' ? 'Confirmed' : 'Dismissed'} before decisions were logged, so who decided isn't known.`}
          </p>
          {r.decision_note && <p className="mt-1 text-slate-600 dark:text-slate-400">{r.decision_note}</p>}
          <button type="button" disabled={busy} onClick={() => onReopen(r)} className="btn-secondary mt-4 px-3 py-1.5 text-sm">Reopen</button>
        </div>
      )}
    </article>
  );
}
