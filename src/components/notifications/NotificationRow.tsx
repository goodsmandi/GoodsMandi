'use client';

// One notification, used by the bell's pop-up (compact) and the full page.

import Link from 'next/link';
import Image from 'next/image';
import {
  fullTime,
  notificationHref,
  notificationMeta,
  notificationText,
  shortTime,
  type NotificationEntry,
  type NotificationIcon,
  type NotificationTone,
} from '@/lib/notifications';

const TONE: Record<NotificationTone, string> = {
  good: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  info: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  warn: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  bad: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  neutral: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};

const ICON_PATHS: Record<NotificationIcon, string> = {
  bid: 'M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z',
  trend: 'M13 7h8m0 0v8m0-8l-8 8-4-4-6 6',
  check: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z',
  tag: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4',
  shield: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z',
  chat: 'M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z',
  calendar: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
  clock: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z',
  undo: 'M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6',
  alert: 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z',
  mail: 'M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
  flag: 'M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2z',
};

function detailText(entry: NotificationEntry): string {
  const n = entry.item;
  if (entry.count > 1 && n.kind === 'new_message') {
    const who = n.actor?.name || 'Someone';
    const item = n.listing?.title ? `"${n.listing.title}"` : 'a listing';
    return `${who} sent you ${entry.count} messages about ${item}.`;
  }
  if (entry.count > 1 && n.kind === 'offer_changed') {
    const who = n.actor?.name || 'Someone';
    const item = n.listing?.title ? `"${n.listing.title}"` : 'a listing';
    return `${who} changed their bid on ${item} ${entry.count} times.`;
  }
  return notificationText(n);
}

export default function NotificationRow({
  entry,
  compact = false,
  onNavigate,
}: {
  entry: NotificationEntry;
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const n = entry.item;
  const meta = notificationMeta(n.kind);
  const photo = n.listing?.photos?.[0] ?? null;

  return (
    <Link
      href={notificationHref(n)}
      onClick={onNavigate}
      className={`group relative flex items-start gap-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
        compact ? 'px-4 py-3' : 'px-4 py-4 sm:px-5'
      } ${entry.unread ? 'bg-emerald-50/60 dark:bg-emerald-500/[0.06]' : ''}`}
    >
      {entry.unread && <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-emerald-500" aria-hidden="true" />}

      <span className={`relative mt-0.5 flex shrink-0 items-center justify-center rounded-full ${TONE[meta.tone]} ${compact ? 'h-8 w-8' : 'h-10 w-10'}`}>
        <svg className={compact ? 'h-4 w-4' : 'h-5 w-5'} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={ICON_PATHS[meta.icon]} />
        </svg>
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`truncate text-sm font-semibold ${entry.unread ? 'text-slate-900 dark:text-white' : 'text-slate-800 dark:text-slate-200'}`}>
            {meta.title}
            {entry.count > 1 && (
              <span className="ml-1.5 rounded-full bg-slate-200 px-1.5 py-px text-[11px] font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                {entry.count}
              </span>
            )}
          </span>
          <time dateTime={n.created_at} title={fullTime(n.created_at)} className="shrink-0 text-xs text-slate-500">
            {entry.unread && <span className="sr-only">New. </span>}
            {shortTime(n.created_at)}
          </time>
        </span>
        <span className={`mt-0.5 block text-sm text-slate-600 dark:text-slate-400 ${compact ? 'line-clamp-2' : ''}`}>{detailText(entry)}</span>
        {!compact && (
          <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 group-hover:underline dark:text-emerald-400">
            {meta.action}
            <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
            </svg>
          </span>
        )}
      </span>

      {!compact && photo && (
        <span className="relative hidden h-14 w-14 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 sm:block dark:border-slate-800 dark:bg-slate-800">
          <Image src={photo} alt="" fill sizes="56px" className="object-cover" />
        </span>
      )}
    </Link>
  );
}
