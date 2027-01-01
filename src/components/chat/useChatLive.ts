'use client';

// "Typing..." and "In this chat now". These go straight between the two open tabs on a private
// channel that only the two people can join (see is_my_chat_topic in the database). Nothing is stored.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

const SEND_EVERY_MS = 2000;
const SHOW_FOR_MS = 4000;

export function useChatLive(supabase: SupabaseClient, listingId: string, me: string | null, other: string, enabled: boolean) {
  const [present, setPresent] = useState(false);
  const [typing, setTyping] = useState(false);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const lastSent = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTyping = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setTyping(false);
  }, []);

  useEffect(() => {
    if (!me || !enabled) return;
    let cancelled = false;
    let joined = false;

    // Only "in this chat" while the tab is really on screen
    const announce = () => {
      const channel = channelRef.current;
      if (!channel || !joined) return;
      if (document.visibilityState === 'visible') void channel.track({});
      else void channel.untrack();
    };

    (async () => {
      // A private channel checks who you are when you join
      await supabase.realtime.setAuth();
      if (cancelled) return;
      const channel = supabase.channel(`chat-live:${listingId}:${[me, other].sort().join(':')}`, {
        config: { private: true, broadcast: { self: false }, presence: { key: me } },
      });
      channelRef.current = channel;
      channel
        .on('presence', { event: 'sync' }, () => setPresent(other in channel.presenceState()))
        .on('broadcast', { event: 'typing' }, ({ payload }) => {
          if (payload?.from !== other) return;
          if (hideTimer.current) clearTimeout(hideTimer.current);
          setTyping(payload.on === true);
          if (payload.on === true) hideTimer.current = setTimeout(() => setTyping(false), SHOW_FOR_MS);
        })
        .subscribe((status) => {
          joined = status === 'SUBSCRIBED';
          if (joined) announce();
        });
    })();

    document.addEventListener('visibilitychange', announce);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', announce);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (channelRef.current) supabase.removeChannel(channelRef.current);
      channelRef.current = null;
      setPresent(false);
      setTyping(false);
    };
  }, [supabase, listingId, me, other, enabled]);

  /** Call on every key press: it only sends every couple of seconds */
  const sendTyping = useCallback(
    (on: boolean) => {
      const channel = channelRef.current;
      if (!channel || channel.state !== 'joined') return;
      if (!on && lastSent.current === 0) return;
      const now = Date.now();
      if (on && now - lastSent.current < SEND_EVERY_MS) return;
      lastSent.current = on ? now : 0;
      void channel.send({ type: 'broadcast', event: 'typing', payload: { from: me, on } });
    },
    [me]
  );

  return { present, typing, sendTyping, clearTyping };
}
