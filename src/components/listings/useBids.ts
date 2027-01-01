'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { BIDS_CHANGED_EVENT, type PublicBid } from '@/lib/bids';

/** Every bid on an item. Loads again whenever the page hears that bids changed. */
export function useBids(listingId: string, enabled = true) {
  const [bids, setBids] = useState<PublicBid[] | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current;
    const { data, error } = await createClient().rpc('listing_bids', { p_listing: listingId });
    if (id !== latest.current) return; // a newer load started
    setFailed(!!error);
    if (!error) setBids((data as PublicBid[] | null) ?? []);
  }, [listingId]);

  useEffect(() => {
    if (!enabled) return;
    const reload = () => void load();
    reload();
    window.addEventListener(BIDS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(BIDS_CHANGED_EVENT, reload);
  }, [enabled, load]);

  return { bids, failed, reload: load };
}

const CHECK_EVERY_MS = 30_000;

/**
 * Tells the page when someone bids on this item. Use it once per page.
 * The database sends an empty signal on a private channel; if that doesn't arrive, a check
 * every half minute and on coming back to the tab keeps the list right.
 */
export function useBidSignal(listingId: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const supabase = createClient();
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    // Accepting a bid changes several rows at once: answer them with one reload
    const changed = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => window.dispatchEvent(new Event(BIDS_CHANGED_EVENT)), 200);
    };
    const check = () => {
      if (document.visibilityState === 'visible') changed();
    };

    (async () => {
      // A private channel checks who you are when you join
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase.channel(`bids:${listingId}`, { config: { private: true } });
      channel.on('broadcast', { event: 'changed' }, changed).subscribe();
    })().catch(() => {
      // The regular check below still runs
    });

    const interval = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', check);
      if (channel) supabase.removeChannel(channel);
    };
  }, [listingId, enabled]);
}
