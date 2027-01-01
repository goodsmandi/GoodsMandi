'use client';

import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Modal } from '@/components/ui/Modal';
import { dayLabel } from '@/lib/chat';
import ChatPhoto from './ChatPhoto';

const LIMIT = 60;

type Row = { id: string; photo_path: string; created_at: string };

/** Every photo in this chat, newest first */
export default function ChatPhotosModal({ supabase, listingId, between, onClose }: {
  supabase: SupabaseClient;
  listingId: string;
  /** The filter that picks this chat's messages */
  between: string;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('chat_messages')
      .select('id, photo_path, created_at')
      .eq('listing_id', listingId)
      .or(between)
      .not('photo_path', 'is', null)
      .order('created_at', { ascending: false })
      .limit(LIMIT)
      .then(({ data, error }) => {
        if (cancelled) return;
        setFailed(!!error);
        setRows((data as Row[] | null) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, listingId, between]);

  return (
    <Modal isOpen onClose={onClose} title="Photos in this chat">
      {!rows ? (
        <div className="skeleton h-40 w-full" />
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-600 dark:text-slate-400">{failed ? 'Couldn’t load the photos. Please try again.' : 'No photos yet.'}</p>
      ) : (
        <>
          <ul className="grid max-h-[60dvh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3">
            {rows.map((row) => (
              <li key={row.id} className="text-xs text-slate-500">
                <ChatPhoto path={row.photo_path} square />
                {dayLabel(row.created_at)}
              </li>
            ))}
          </ul>
          {rows.length === LIMIT && <p className="mt-3 text-xs text-slate-500">Showing the latest {LIMIT}.</p>}
        </>
      )}
    </Modal>
  );
}
