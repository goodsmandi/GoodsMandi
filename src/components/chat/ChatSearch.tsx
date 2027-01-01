'use client';

// Finds words in this chat, including messages that aren't on screen yet

import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { likePattern } from '@/lib/chat';
import { Icon } from './icons';

const LIMIT = 50;

type Props = {
  supabase: SupabaseClient;
  listingId: string;
  /** The filter that picks this chat's messages */
  between: string;
  onShow: (id: string) => void;
  onClose: () => void;
};

export default function ChatSearch({ supabase, listingId, between, onShow, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ ids: string[]; at: number; failed?: boolean } | null>(null);
  const latest = useRef(0);

  // Waits for a pause in typing, and ignores answers to an older question
  useEffect(() => {
    const q = query.trim();
    const turn = ++latest.current;
    if (q.length < 2) return;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('id')
        .eq('listing_id', listingId)
        .or(between)
        .is('deleted_at', null)
        .ilike('message_text', likePattern(q))
        .order('created_at', { ascending: false })
        .limit(LIMIT);
      if (turn !== latest.current) return;
      const ids = (data ?? []).map((row) => row.id as string);
      setFound({ ids, at: 0, failed: !!error });
      if (ids.length > 0) onShow(ids[0]);
    }, 300);
    return () => clearTimeout(timer);
  }, [supabase, listingId, between, query, onShow]);

  const step = (by: number) => {
    if (!found || found.ids.length === 0) return;
    const at = (found.at + by + found.ids.length) % found.ids.length;
    setFound({ ...found, at });
    onShow(found.ids[at]);
  };

  const ready = query.trim().length >= 2 && found;
  const button = 'rounded-full p-2 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40';

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        step(1);
      }}
      className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-3 py-2"
    >
      <input
        type="search"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        placeholder="Search in this chat"
        aria-label="Search in this chat"
        className="input-field min-w-0 flex-1 py-1.5 text-sm"
      />
      <span className="shrink-0 px-1 text-xs text-slate-600 dark:text-slate-400" role="status">
        {!ready ? '' : ready.failed ? 'Try again' : ready.ids.length === 0 ? 'Not found' : `${ready.at + 1} of ${ready.ids.length}${ready.ids.length === LIMIT ? '+' : ''}`}
      </span>
      <button type="button" onClick={() => step(1)} disabled={!ready || ready.ids.length < 2} className={button} aria-label="Older match"><Icon name="back" className="h-4 w-4 rotate-90" /></button>
      <button type="button" onClick={() => step(-1)} disabled={!ready || ready.ids.length < 2} className={button} aria-label="Newer match"><Icon name="forward" className="h-4 w-4 rotate-90" /></button>
      <button type="button" onClick={onClose} className={button} aria-label="Close search"><Icon name="close" /></button>
    </form>
  );
}
