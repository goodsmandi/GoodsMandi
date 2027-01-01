'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { formatPrice } from '@/lib/utils';
import {
  BAN_REASONS, MESSAGE_TEMPLATES, RESET_REASONS, actionLabel, adminError, formatDate, formatDateTime, timeAgo,
} from '@/lib/admin';
import { useActionDialog } from '@/components/admin/ActionDialog';
import ListingPanel from '@/components/admin/ListingPanel';
import { oneOf, useListParams, useNow } from '@/components/admin/hooks';

type Detail = {
  profile: {
    id: string; name: string; email: string; year_of_study: number | null; branch_course: string | null;
    profile_photo_url: string | null; created_at: string; last_sign_in_at: string | null; email_confirmed_at?: string | null;
    banned: boolean; warning_count: number; is_admin: boolean; rating_avg: number | string | null; total_items_sold: number;
  };
  counts: {
    active_listings: number; sold_listings: number; removed_listings: number; offers_made: number; messages_sent: number;
    reports_against: number; reports_waiting: number; reports_made: number; reports_made_dismissed: number; ratings: number;
  };
  consent: { notice_version: string; accepted_at: string } | null;
  listings: { id: string; title: string; status: string; removed_reason: string | null; flagged: boolean; asking_price: number; created_at: string }[];
  offers: { id: string; amount: number; status: string; created_at: string; listing_id: string; listing_title: string; asking_price: number }[];
  reports_against: { id: string; category: string; status: string; description: string; created_at: string; reporter_name: string | null }[];
  reports_made: { id: string; category: string; status: string; created_at: string; reported_id: string; reported_name: string | null }[];
  admin_history: { id: string; action: string; reason: string | null; created_at: string; admin_name: string | null }[];
};

const LISTING_BADGE: Record<string, string> = { active: 'badge-success', sold: 'badge-info', removed: 'badge-danger' };
const REPORT_BADGE: Record<string, string> = { pending: 'badge-warning', confirmed: 'badge-danger', dismissed: 'badge-neutral' };
const TABS = ['reports', 'listings', 'offers', 'history'] as const;
const linkClass = 'text-emerald-700 dark:text-emerald-400 hover:underline';

export default function UserDetail({ id }: { id: string }) {
  const router = useRouter();
  const now = useNow();
  const { showToast } = useToast();
  const { ask, dialog } = useActionDialog();
  const [supabase] = useState(() => createClient());
  const [params, setParams] = useListParams();
  const tab = oneOf(params.get('tab'), TABS);
  const openItem = params.get('item');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc('admin_get_user', { p_id: id });
    if (rpcError) setError(adminError(rpcError, "Couldn't load this user."));
    else setDetail(data as Detail);
  }, [supabase, id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the query resolves
    load();
  }, [load]);

  const closePanel = useCallback(() => setParams({ item: null }), [setParams]);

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
    router.refresh();
  };

  if (error) {
    return (
      <div className="glass-card p-8 text-center">
        <p className="mb-4 text-red-700 dark:text-red-300" role="alert">{error}</p>
        <Link href="/admin/users" className="btn-secondary">Back to users</Link>
      </div>
    );
  }
  if (!detail) return <div className="glass-card skeleton h-64" aria-busy="true" />;

  const { profile: p, counts: c } = detail;
  const first = p.name.split(/\s+/)[0];

  const message = async () => {
    const text = await ask({ title: `Message ${p.name}`, body: 'It shows up in their notifications, from "the GoodsMandi team". They can\'t reply to it.', field: 'required', fieldLabel: 'Message', maxLength: 1000, presets: MESSAGE_TEMPLATES, confirmLabel: 'Send' });
    if (text !== null) await run(supabase.rpc('admin_send_message', { p_target: p.id, p_message: text, p_listing: null }), 'Message sent');
  };
  const addNote = async () => {
    const text = await ask({ title: `Note about ${p.name}`, body: "Only admins see it here. Keep to facts that help with a decision, because students can ask what we hold about them. Notes can't be edited or deleted.", field: 'required', fieldLabel: 'Note', confirmLabel: 'Save note' });
    if (text === null) return;
    await run(supabase.rpc('admin_add_note', { p_user: p.id, p_note: text }), 'Note saved');
    setParams({ tab: 'history' });
  };
  const ban = async () => {
    const reason = await ask(p.banned
      ? { title: `Lift the ban on ${p.name}?`, body: 'The listings that the ban took down come back.', field: 'optional', presets: ['Appeal accepted', 'Banned by mistake'], confirmLabel: 'Lift ban' }
      : { title: `Ban ${p.name}?`, body: "Their listings are taken down, and they can't list, offer, chat, rate or report. You can lift the ban later.", field: 'required', presets: BAN_REASONS, confirmLabel: 'Ban', danger: true });
    if (reason !== null) await run(supabase.rpc('admin_set_ban', { target: p.id, ban: !p.banned, reason: reason || null }), p.banned ? 'Ban lifted' : `${p.name} is banned`);
  };
  const resetWarnings = async () => {
    const reason = await ask({ title: `Reset ${p.name}'s warnings to 0?`, field: 'optional', presets: RESET_REASONS, confirmLabel: 'Reset' });
    if (reason !== null) await run(supabase.rpc('admin_reset_warnings', { target: p.id, reason: reason || null }), 'Warnings are back to 0');
  };
  const setAdmin = async () => {
    const reason = await ask(p.is_admin
      ? { title: `Take admin rights away from ${p.name}?`, field: 'optional', confirmLabel: 'Take away', danger: true }
      : { title: `Make ${p.name} an admin?`, body: "They will see every student's email and reported chats, and can moderate the whole site.", field: 'optional', confirmLabel: 'Make admin' });
    if (reason !== null) await run(supabase.rpc('admin_set_admin', { target: p.id, make_admin: !p.is_admin, reason: reason || null }), p.is_admin ? 'Admin rights removed' : `${p.name} is now an admin`);
  };

  const tabs: { value: (typeof TABS)[number]; label: string; count: number }[] = [
    { value: 'reports', label: 'Reports', count: c.reports_against + c.reports_made },
    { value: 'listings', label: 'Listings', count: c.active_listings + c.sold_listings + c.removed_listings },
    { value: 'offers', label: 'Offers', count: c.offers_made },
    { value: 'history', label: 'Notes and history', count: detail.admin_history.length },
  ];
  const empty = (text: string) => <p className="p-5 text-sm text-slate-600 dark:text-slate-400">{text}</p>;
  const latest = (shown: number, all: number) => all > shown && <p className="px-5 py-3 text-xs text-slate-500">Showing the latest {shown} of {all}.</p>;

  return (
    <div className="space-y-5">
      <button type="button" onClick={() => (window.history.length > 1 ? router.back() : router.push('/admin/users'))} className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
        <span aria-hidden="true">← </span>Back
      </button>

      <section className="glass-card rounded-lg p-5">
        <div className="flex flex-wrap items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700 text-xl font-semibold text-slate-900 dark:text-white">
            {p.profile_photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.profile_photo_url} alt="" className="h-full w-full object-cover" />
            ) : (
              p.name.charAt(0).toUpperCase()
            )}
          </span>
          <div className="min-w-0 flex-1 basis-60">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-words text-2xl font-semibold text-slate-900 dark:text-white">{p.name}</h2>
              {p.is_admin && <span className="badge-info">Admin</span>}
              {p.banned && <span className="badge-danger">Banned</span>}
              {p.warning_count > 0 && <span className="badge-warning">{p.warning_count}/3 warnings</span>}
              {p.email_confirmed_at === null && <span className="badge-neutral">Email not confirmed</span>}
            </div>
            <p className="break-all text-sm text-slate-600 dark:text-slate-400">{p.email}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {p.year_of_study ? `Year ${p.year_of_study}` : 'Year not set'}{p.branch_course ? `, ${p.branch_course}` : ''} · joined {formatDate(p.created_at)} · last seen {p.last_sign_in_at ? timeAgo(p.last_sign_in_at, now) : 'never'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {detail.consent ? `Agreed to Privacy Notice ${detail.consent.notice_version} on ${formatDate(detail.consent.accepted_at)}.` : 'No consent record: this account was created before consent was recorded.'}
              {' '}<Link href={`/profile/${p.id}`} className={linkClass}>View public profile</Link>
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={message} className="btn-primary px-3 py-1.5 text-sm">Message {first}</button>
          <button type="button" disabled={busy} onClick={addNote} className="btn-secondary px-3 py-1.5 text-sm">Add a note</button>
          {p.warning_count > 0 && <button type="button" disabled={busy} onClick={resetWarnings} className="btn-secondary px-3 py-1.5 text-sm">Reset warnings</button>}
          <button type="button" disabled={busy} onClick={ban} className={`${p.banned ? 'btn-secondary' : 'btn-danger'} px-3 py-1.5 text-sm disabled:opacity-50`}>{p.banned ? 'Lift ban' : 'Ban'}</button>
          <button type="button" disabled={busy} onClick={setAdmin} className="btn-ghost px-3 py-1.5 text-sm">{p.is_admin ? 'Remove admin rights' : 'Make admin'}</button>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-slate-200 pt-4 text-sm dark:border-slate-800 sm:grid-cols-4">
          {([
            ['Listings', `${c.active_listings} active, ${c.sold_listings} sold`],
            ['Offers and messages', `${c.offers_made} ${c.offers_made === 1 ? 'offer' : 'offers'}, ${c.messages_sent} ${c.messages_sent === 1 ? 'message' : 'messages'}`],
            ['Reports against', `${c.reports_against}${c.reports_waiting > 0 ? `, ${c.reports_waiting} waiting` : ''}`],
            ['Rating', c.ratings > 0 ? `${Number(p.rating_avg).toFixed(1)} from ${c.ratings}` : 'None yet'],
          ] as const).map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="glass-card overflow-hidden rounded-lg">
        <div role="tablist" aria-label="Details" className="no-scrollbar flex overflow-x-auto border-b border-slate-200 dark:border-slate-800">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => setParams({ tab: t.value === 'reports' ? null : t.value })}
              className={`-mb-px whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium ${tab === t.value ? 'border-emerald-500 text-slate-900 dark:text-white' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'}`}
            >
              {t.label} <span className="tabular-nums text-slate-500">{t.count}</span>
            </button>
          ))}
        </div>

        {tab === 'reports' && (
          <div className="grid gap-x-8 gap-y-6 p-5 text-sm lg:grid-cols-2">
            <div>
              <h3 className="mb-3 font-semibold text-slate-900 dark:text-white">Against {first}</h3>
              {detail.reports_against.length === 0 ? <p className="text-slate-600 dark:text-slate-400">None.</p> : (
                <ul className="space-y-3">
                  {detail.reports_against.map((r) => (
                    <li key={r.id}>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/admin/reports?id=${r.id}`} className={`font-medium ${linkClass}`}>{r.category}</Link>
                        <span className={REPORT_BADGE[r.status] ?? 'badge-neutral'}>{r.status === 'pending' ? 'waiting' : r.status}</span>
                        <span className="text-xs text-slate-500">by {r.reporter_name ?? 'a deleted account'} · {formatDate(r.created_at)}</span>
                      </div>
                      {r.description && <p className="mt-1 whitespace-pre-wrap break-words text-slate-600 dark:text-slate-400">{r.description}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-1 font-semibold text-slate-900 dark:text-white">Sent by {first}</h3>
              <p className="mb-3 text-xs text-slate-500">{c.reports_made} sent, {c.reports_made_dismissed} dismissed</p>
              <ul className="space-y-2">
                {detail.reports_made.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2">
                    <Link href={`/admin/reports?id=${r.id}`} className={linkClass}>{r.category}</Link>
                    <span className={REPORT_BADGE[r.status] ?? 'badge-neutral'}>{r.status === 'pending' ? 'waiting' : r.status}</span>
                    <span className="text-xs text-slate-500">about {r.reported_name ?? 'a student'} · {formatDate(r.created_at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {tab === 'listings' && (detail.listings.length === 0 ? empty('No listings.') : (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
            {detail.listings.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
                <button type="button" onClick={() => setParams({ item: l.id })} className="min-w-0 flex-1 basis-40 break-words text-left font-medium text-slate-900 hover:underline dark:text-slate-100">{l.title}</button>
                <span className="text-slate-700 dark:text-slate-300">{formatPrice(Number(l.asking_price))}</span>
                <span className={LISTING_BADGE[l.status] ?? 'badge-neutral'}>{l.status}{l.removed_reason ? ` (${l.removed_reason})` : ''}</span>
                {l.flagged && <span className="badge-warning">flagged</span>}
                <span className="text-xs text-slate-500">{formatDate(l.created_at)}</span>
              </li>
            ))}
            {latest(detail.listings.length, c.active_listings + c.sold_listings + c.removed_listings)}
          </ul>
        ))}

        {tab === 'offers' && (detail.offers.length === 0 ? empty('No offers.') : (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
            {detail.offers.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
                <button type="button" onClick={() => setParams({ item: o.listing_id })} className="min-w-0 flex-1 basis-40 break-words text-left font-medium text-slate-900 hover:underline dark:text-slate-100">{o.listing_title}</button>
                <span className="text-slate-700 dark:text-slate-300">{formatPrice(Number(o.amount))} <span className="text-xs text-slate-500">of {formatPrice(Number(o.asking_price))}</span></span>
                <span className="badge-neutral">{o.status}</span>
                <span className="text-xs text-slate-500">{formatDate(o.created_at)}</span>
              </li>
            ))}
            {latest(detail.offers.length, c.offers_made)}
          </ul>
        ))}

        {tab === 'history' && (detail.admin_history.length === 0 ? empty('No notes, and no admin has done anything about this account yet.') : (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
            {detail.admin_history.map((a) => (
              <li key={a.id} className="px-5 py-3">
                <span className="font-medium text-slate-800 dark:text-slate-200">{actionLabel(a.action)}</span>
                <span className="text-slate-500"> · {a.admin_name ?? 'an admin'} · {formatDateTime(a.created_at)}</span>
                {a.reason && <p className="whitespace-pre-wrap break-words text-slate-600 dark:text-slate-400">{a.reason}</p>}
              </li>
            ))}
          </ul>
        ))}
      </section>

      {openItem && <ListingPanel key={openItem} id={openItem} onClose={closePanel} onChanged={load} />}
      {dialog}
    </div>
  );
}
