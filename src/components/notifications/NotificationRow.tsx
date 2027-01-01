'use client';

// One notification, used by the bell's pop-up (compact) and the full page.

import Link from 'next/link';
import Image from 'next/image';
import {
  fullTime,
  notificationLink,
  notificationMeta,
  notificationText,
  shortTime,
  type NotificationEntry,
  type NotificationExtra,
  type NotificationIcon,
  type NotificationTone,
} from '@/lib/notifications';

const TONE: Record<NotificationTone, string> = {
  good: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  info: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  warn: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  bad: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  neutral: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

const ICON_PATHS: Record<NotificationIcon, string> = {
  bid: 'M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z',
  trend: 'M13 7h8m0 0v8m0-8l-8 8-4-4-6 6',
  check: 'M5 13l4 4L19 7',
  box: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4',
  shield: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z',
  chat: 'M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z',
  calendar: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
  clock: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z',
  undo: 'M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6',
  alert: 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z',
  mail: 'M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
  flag: 'M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2z',
};

function KindIcon({ icon, tone, className, iconClass }: { icon: NotificationIcon; tone: NotificationTone; className: string; iconClass: string }) {
  return (
    <span className={`flex items-center justify-center rounded-full ${TONE[tone]} ${className}`} aria-hidden="true">
      <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={ICON_PATHS[icon]} />
      </svg>
    </span>
  );
}

export default function NotificationRow({ entry, extra, compact = false, onOpen }: {
  entry: NotificationEntry;
  extra?: NotificationExtra;
  compact?: boolean;
  /** The row was opened: mark it as read */
  onOpen: () => void;
}) {
  const n = entry.item;
  const meta = notificationMeta(n.kind);
  const link = notificationLink(n, extra);
  const photo = n.listing?.photos?.[0];
  const size = compact ? 'h-10 w-10' : 'h-12 w-12';

  const className = `group relative flex w-full items-start gap-3 text-left transition-colors ${
    compact ? 'px-4 py-3' : 'px-4 py-4 sm:px-5'
  } ${entry.unread ? 'bg-emerald-50/70 dark:bg-emerald-500/[0.07]' : ''} ${
    link || entry.unread ? 'hover:bg-slate-100 dark:hover:bg-slate-800/60' : ''
  }`;

  const body = (
    <>
      {photo ? (
        <span className={`relative shrink-0 ${size}`}>
          <Image src={photo} alt="" fill sizes="48px" className="rounded-md border border-slate-200 bg-slate-100 object-cover dark:border-slate-700 dark:bg-slate-800" />
          <KindIcon icon={meta.icon} tone={meta.tone} className="absolute -bottom-1.5 -right-1.5 h-[22px] w-[22px] ring-2 ring-white dark:ring-slate-900" iconClass="h-3 w-3" />
        </span>
      ) : (
        <KindIcon icon={meta.icon} tone={meta.tone} className={`shrink-0 ${size}`} iconClass="h-5 w-5" />
      )}

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className={`min-w-0 text-sm ${entry.unread ? 'font-semibold text-slate-900 dark:text-white' : 'font-medium text-slate-800 dark:text-slate-200'}`}>
            {entry.unread && <span className="sr-only">Unread: </span>}
            {meta.title}
          </span>
          <span className="flex shrink-0 items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <time dateTime={n.created_at} title={fullTime(n.created_at)}>{shortTime(n.created_at)}</time>
            {entry.unread && <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" aria-hidden="true" />}
          </span>
        </span>

        <span className={`mt-0.5 whitespace-pre-line break-words text-sm text-slate-600 dark:text-slate-400 ${compact ? 'line-clamp-2' : 'block'}`}>
          {notificationText(entry)}
        </span>

        {extra?.quote && (
          <span className={`mt-1.5 break-words border-l-2 border-slate-300 pl-2 text-sm text-slate-700 dark:border-slate-600 dark:text-slate-300 ${compact ? 'line-clamp-1' : 'line-clamp-2'}`}>
            {extra.quote}
          </span>
        )}

        {extra && extra.facts.length > 0 && (
          <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs font-medium text-slate-800 dark:text-slate-200">
            {extra.facts.map((fact) => <span key={fact}>{fact}</span>)}
          </span>
        )}

        {!compact && link && (
          <span className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 group-hover:underline dark:text-emerald-400">
            {link.label}
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
            </svg>
          </span>
        )}
      </span>
    </>
  );

  if (link) return <Link href={link.href} onClick={onOpen} className={className}>{body}</Link>;
  // Nothing more to open. The pop-up cuts long messages short, so it leads to the full list.
  if (compact) return <Link href="/notifications" onClick={onOpen} className={className}>{body}</Link>;
  if (entry.unread) return <button type="button" onClick={onOpen} title="Mark as read" className={className}>{body}</button>;
  return <div className={className}>{body}</div>;
}
