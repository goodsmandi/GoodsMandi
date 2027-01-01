'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/ui/Toast';
import NotificationRow from '@/components/notifications/NotificationRow';
import { useNotifications, type NotificationFilter } from '@/components/notifications/useNotifications';
import { NOTIFICATION_CATEGORIES, collapseNotifications, groupByDay } from '@/lib/notifications';

const PAGE_SIZE = 30;

const FILTERS: { key: NotificationFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  ...NOTIFICATION_CATEGORIES,
];

const EMPTY: Record<NotificationFilter, { title: string; text: string }> = {
  all: { title: 'Nothing yet', text: 'Bids on your items, accepted bids, messages and account updates show up here.' },
  unread: { title: "You're all caught up", text: 'There is nothing you haven’t read.' },
  selling: { title: 'Nothing about selling yet', text: 'Bids on your items, cancelled purchases and expired listings show up here.' },
  buying: { title: 'Nothing about buying yet', text: 'Accepted bids, higher bids from others and called-off sales show up here.' },
  chat: { title: 'Nothing about chats yet', text: 'New messages and meet-up plans show up here.' },
  account: { title: 'Nothing about your account', text: 'Replies to your reports, moderator decisions and messages from the GoodsMandi team show up here.' },
};

export default function NotificationsPage() {
  const { showToast } = useToast();
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [size, setSize] = useState(PAGE_SIZE);
  const [marking, setMarking] = useState(false);
  const { items, hasMore, loadingMore, extras, unread, error, reload, markRead } = useNotifications(filter, size);

  const groups = useMemo(() => groupByDay(collapseNotifications(items ?? [])), [items]);

  const choose = (next: NotificationFilter) => {
    setFilter(next);
    setSize(PAGE_SIZE);
  };

  const markAll = async () => {
    setMarking(true);
    if (!(await markRead(null))) showToast("Couldn't mark them as read. Please try again.", 'error');
    setMarking(false);
  };

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="mb-1 text-2xl font-semibold text-slate-900 dark:text-white">Notifications</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {items === null ? 'Bids, sales, messages and account updates.' : unread.all > 0 ? `${unread.all} unread` : 'Everything is read.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {unread.all > 0 && (
            <button type="button" onClick={markAll} disabled={marking} className="btn-secondary px-3 py-1.5 text-sm">
              Mark all as read
            </button>
          )}
          <Link href="/profile/settings/notifications" className="btn-secondary px-3 py-1.5 text-sm">
            Settings
          </Link>
        </div>
      </div>

      <div role="group" aria-label="Show" className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {FILTERS.map(({ key, label }) => {
          const active = filter === key;
          const count = key === 'all' ? 0 : key === 'unread' ? unread.all : unread[key];
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => choose(key)}
              className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ${
                active
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-500'
              }`}
            >
              {label}
              {count > 0 && (
                <span className="min-w-[18px] rounded-full bg-emerald-700 px-1 text-center text-[11px] font-semibold leading-[18px] text-white">
                  {count > 99 ? '99+' : count}
                  <span className="sr-only"> unread</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      {items === null && error ? (
        <div className="glass-card px-6 py-12 text-center">
          <h2 className="mb-2 text-lg font-medium text-slate-900 dark:text-white">Couldn&apos;t load your notifications</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">Check your connection and try again.</p>
          <button type="button" onClick={reload} className="btn-secondary mt-4">Try again</button>
        </div>
      ) : items === null ? (
        <div className="glass-card divide-y divide-slate-200 dark:divide-slate-800" aria-busy="true" aria-label="Loading">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex gap-3 p-4 sm:px-5">
              <div className="skeleton h-12 w-12 shrink-0" />
              <div className="flex-1 space-y-2 pt-1">
                <div className="skeleton h-4 w-1/3" />
                <div className="skeleton h-3 w-3/4" />
              </div>
            </div>
          ))}
        </div>
      ) : groups.length === 0 ? (
        <div className="glass-card px-6 py-12 text-center">
          <h2 className="mb-2 text-lg font-medium text-slate-900 dark:text-white">{EMPTY[filter].title}</h2>
          <p className="mx-auto max-w-sm text-slate-600 dark:text-slate-400">{EMPTY[filter].text}</p>
          {filter !== 'all' && (
            <button type="button" onClick={() => choose('all')} className="btn-secondary mt-4 px-3 py-1.5 text-sm">
              Show all
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h2 className="mb-2 text-sm font-medium text-slate-600 dark:text-slate-400">{group.label}</h2>
              <ul className="glass-card divide-y divide-slate-200 overflow-hidden dark:divide-slate-800">
                {group.entries.map((entry) => (
                  <li key={entry.item.id}>
                    <NotificationRow
                      entry={entry}
                      extra={extras[entry.item.id]}
                      onOpen={() => { if (entry.unread) void markRead(entry.ids); }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {(hasMore || loadingMore) && (
            <div className="text-center">
              <button type="button" onClick={() => setSize(size + PAGE_SIZE)} disabled={loadingMore} className="btn-secondary px-4 py-2 text-sm">
                {loadingMore ? 'Loading…' : 'Show older'}
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-center text-sm text-red-600 dark:text-red-400">
              Couldn&apos;t refresh the list.{' '}
              <button type="button" onClick={reload} className="font-medium underline">Try again</button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
