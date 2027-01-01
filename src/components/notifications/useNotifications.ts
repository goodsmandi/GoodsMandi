'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { errorMessage } from '@/lib/utils';
import {
  NOTIFICATIONS_CHANGED_EVENT,
  NOTIFICATIONS_READ_EVENT,
  NOTIFICATION_COLUMNS,
  kindsIn,
  loadNotificationExtras,
  notificationMeta,
  type AppNotification,
  type NotificationCategory,
  type NotificationExtra,
  type NotificationKind,
} from '@/lib/notifications';

export type NotificationFilter = 'all' | 'unread' | NotificationCategory;
export type UnreadCounts = Record<'all' | NotificationCategory, number>;

const NO_UNREAD: UnreadCounts = { all: 0, selling: 0, buying: 0, chat: 0, account: 0 };

type Loaded = {
  /** What was asked for, so a list for another filter is never shown by mistake */
  filter: NotificationFilter;
  size: number;
  items: AppNotification[];
  hasMore: boolean;
};

/**
 * The newest `size` notifications that match the filter, kept up to date while `enabled`.
 * Nothing is marked as read by loading it: that happens when a row is opened, or with markRead(null).
 */
export function useNotifications(filter: NotificationFilter, size: number, enabled = true) {
  const [supabase] = useState(() => createClient());
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [extras, setExtras] = useState<Record<string, NotificationExtra>>({});
  const [unread, setUnread] = useState<UnreadCounts>(NO_UNREAD);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      let query = supabase.from('notifications').select(NOTIFICATION_COLUMNS);
      if (filter === 'unread') query = query.is('read_at', null);
      else if (filter !== 'all') query = query.in('kind', kindsIn(filter));

      const [list, unreadRows] = await Promise.all([
        // One more than needed, to know if there are older ones
        query.order('created_at', { ascending: false }).order('id').limit(size + 1),
        supabase.from('notifications').select('kind').is('read_at', null).limit(1000),
      ]);
      if (request !== latest.current) return; // a newer load started
      if (list.error) throw list.error;

      const rows = (list.data as unknown as AppNotification[] | null) ?? [];
      const items = rows.slice(0, size);
      setLoaded({ filter, size, items, hasMore: rows.length > size });
      setError(null);

      if (!unreadRows.error) {
        const counts = { ...NO_UNREAD };
        for (const { kind } of (unreadRows.data ?? []) as { kind: NotificationKind }[]) {
          counts.all += 1;
          counts[notificationMeta(kind).category] += 1;
        }
        setUnread(counts);
      }

      // The list is readable already; amounts and message text follow
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const found = await loadNotificationExtras(supabase, data.session.user.id, items);
      if (request === latest.current) setExtras(found);
    } catch (err) {
      if (request === latest.current) setError(errorMessage(err, "Couldn't load your notifications."));
    }
  }, [supabase, filter, size]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Several changes often arrive together: answer them with one load
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 250);
    };
    // Live updates stop while a phone sleeps, so look again on coming back
    const onVisible = () => {
      if (document.visibilityState === 'visible') soon();
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the query resolves
    void load();
    window.addEventListener(NOTIFICATIONS_READ_EVENT, soon);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, soon);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, soon);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, soon);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, load]);

  /** Marks these as read, or every notification with null. False if it didn't work. */
  const markRead = useCallback(
    async (ids: string[] | null): Promise<boolean> => {
      const { error: failed } = await supabase.rpc('mark_notifications_read', ids ? { p_ids: ids } : {});
      if (failed) return false;
      // Updates the bell's number and every open list, this one included
      window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
      return true;
    },
    [supabase],
  );

  const current = loaded?.filter === filter ? loaded : null;
  return {
    items: current?.items ?? null,
    hasMore: current?.hasMore ?? false,
    loadingMore: !!current && current.size < size && !error,
    extras,
    unread,
    error,
    reload: load,
    markRead,
  };
}
