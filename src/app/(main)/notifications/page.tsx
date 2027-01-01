'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { errorMessage } from '@/lib/utils';
import NotificationRow from '@/components/notifications/NotificationRow';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_COLUMNS,
  collapseNotifications,
  groupByDay,
  notificationMeta,
  type AppNotification,
  type NotificationCategory,
} from '@/lib/notifications';

const PAGE_SIZE = 40;

type Filter = 'all' | 'new' | NotificationCategory;

const EMPTY_TEXT: Record<Filter, string> = {
  all: "You'll see bids on your items, accepted bids, messages and account updates here.",
  new: "You're all caught up. Nothing new since your last visit.",
  selling: 'Bids on your items, expired listings and cancelled deals show up here.',
  buying: 'Accepted bids, outbid alerts and items you bid on show up here.',
  chat: 'New messages and meet-up plans show up here.',
  account: 'Replies to your reports, messages from the GoodsMandi team and account changes show up here.',
};

export default function NotificationsPage() {
  const [supabase] = useState(() => createClient());
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  const fetchPage = useCallback(
    async (offset: number) => {
      const { data, error } = await supabase
        .from('notifications')
        .select(NOTIFICATION_COLUMNS)
        .order('created_at', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = (data as unknown as AppNotification[]) ?? [];

      // Seen now: clear the badge. The list keeps showing which ones were new.
      if (rows.some((n) => !n.read_at)) {
        await supabase.rpc('mark_notifications_read');
        // Tell the navbar to clear its badge now
        window.dispatchEvent(new Event('notifications-read'));
      }
      return rows;
    },
    [supabase],
  );

  useEffect(() => {
    let cancelled = false;
    fetchPage(0)
      .then((rows) => {
        if (cancelled) return;
        setItems(rows);
        setHasMore(rows.length === PAGE_SIZE);
      })
      .catch((err) => !cancelled && setFetchError(errorMessage(err, 'An unexpected error occurred')))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [fetchPage]);

  const loadMore = async () => {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const rows = await fetchPage(items.length);
      setItems((prev) => {
        const seen = new Set(prev.map((n) => n.id));
        return [...prev, ...rows.filter((n) => !seen.has(n.id))];
      });
      setHasMore(rows.length === PAGE_SIZE);
    } catch (err) {
      setMoreError(errorMessage(err, "Couldn't load more."));
    } finally {
      setLoadingMore(false);
    }
  };

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: items.length, new: 0, selling: 0, buying: 0, chat: 0, account: 0 };
    for (const n of items) {
      c[notificationMeta(n.kind).category] += 1;
      if (!n.read_at) c.new += 1;
    }
    return c;
  }, [items]);

  const groups = useMemo(() => {
    const shown = items.filter((n) =>
      filter === 'all' ? true : filter === 'new' ? !n.read_at : notificationMeta(n.kind).category === filter,
    );
    return groupByDay(collapseNotifications(shown));
  }, [items, filter]);

  const tabs: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    ...(counts.new > 0 ? [{ key: 'new' as Filter, label: 'New' }] : []),
    ...NOTIFICATION_CATEGORIES,
  ];

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white mb-1">Notifications</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {loading
              ? 'Bids, sales, messages and account updates.'
              : counts.new > 0
                ? `${counts.new} new since your last visit. They're marked as seen now.`
                : "You're all caught up."}
          </p>
        </div>
        <Link
          href="/profile/settings/notifications"
          className="btn-secondary inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-sm"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          <span className="hidden sm:inline">Choose what you get</span>
          <span className="sm:hidden">Settings</span>
        </Link>
      </div>

      {!loading && !fetchError && items.length > 0 && (
        <div role="tablist" aria-label="Filter notifications" className="mb-4 -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {tabs.map((t) => {
            const active = filter === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(t.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ${
                  active
                    ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-slate-950'
                    : 'border-slate-300 text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 dark:hover:border-slate-500'
                }`}
              >
                {t.label}
                <span className={`text-xs ${active ? 'opacity-90' : 'text-slate-500'}`}>{counts[t.key]}</span>
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="glass-card divide-y divide-slate-200 dark:divide-slate-800" aria-busy="true">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex gap-3 p-4">
              <div className="skeleton h-10 w-10 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-1/3" />
                <div className="skeleton h-3 w-3/4" />
              </div>
            </div>
          ))}
        </div>
      ) : fetchError ? (
        <div className="glass-card px-6 py-12 text-center">
          <h2 className="text-lg font-medium text-slate-900 dark:text-white mb-2">Couldn&apos;t load your notifications</h2>
          <button type="button" onClick={() => window.location.reload()} className="btn-secondary mt-3">
            Refresh
          </button>
          <p className="mt-4 text-xs text-slate-400 dark:text-slate-600">{fetchError}</p>
        </div>
      ) : groups.length === 0 ? (
        <div className="glass-card px-6 py-12 text-center">
          <h2 className="text-lg font-medium text-slate-900 dark:text-white mb-2">
            {items.length === 0 ? 'Nothing yet' : 'Nothing here'}
          </h2>
          <p className="text-slate-600 dark:text-slate-400 max-w-sm mx-auto">{EMPTY_TEXT[filter]}</p>
          {items.length > 0 && filter !== 'all' && (
            <button type="button" onClick={() => setFilter('all')} className="btn-secondary mt-4 px-3 py-1.5 text-sm">
              Show all notifications
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.label}</h2>
              <ul className="glass-card divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                {g.entries.map((e) => (
                  <li key={e.item.id}>
                    <NotificationRow entry={e} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {!loading && !fetchError && (hasMore || moreError) && (
        <div className="mt-6 text-center">
          <button type="button" onClick={loadMore} disabled={loadingMore} className="btn-secondary px-4 py-2 text-sm">
            {loadingMore ? 'Loading…' : 'Show older notifications'}
          </button>
          {moreError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{moreError}</p>}
        </div>
      )}

      {!loading && !fetchError && items.length > 0 && (
        <p className="mt-6 text-center text-xs text-slate-500">
          Tap a notification to open it. Turned-off kinds stop new ones; earlier ones stay here.
        </p>
      )}
    </div>
  );
}
