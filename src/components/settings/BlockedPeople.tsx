'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useSettings } from '@/components/settings/SettingsProvider';
import { Panel, formatDate, mutedText } from '@/components/settings/ui';
import Avatar from '@/components/chat/Avatar';

type Blocked = { blocked_id: string; created_at: string; person: { name: string | null; profile_photo_url: string | null } | null };

/** People you blocked from a chat, with a way back */
export default function BlockedPeople() {
  const { supabase, userId } = useSettings();
  const { showToast } = useToast();
  const [people, setPeople] = useState<Blocked[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    supabase
      .from('user_blocks')
      .select('blocked_id, created_at, person:profiles!blocked_id(name, profile_photo_url)')
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        setFailed(!!error);
        setPeople((data as unknown as Blocked[] | null) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, userId]);

  const unblock = async (person: Blocked) => {
    setBusy(person.blocked_id);
    const { error } = await supabase.from('user_blocks').delete().eq('blocked_id', person.blocked_id);
    setBusy(null);
    if (error) {
      showToast("Couldn't unblock them. Please try again.", 'error');
      return;
    }
    setPeople((prev) => (prev ?? []).filter((p) => p.blocked_id !== person.blocked_id));
    showToast(`${person.person?.name || 'Student'} is unblocked`, 'success');
  };

  return (
    <Panel title="Blocked people" intro="They can't message you or make offers on your items, and you can't message them. They aren't told." flush>
      {!people ? (
        <div className="px-5 py-4"><div className="skeleton h-8 w-1/2" /></div>
      ) : people.length === 0 ? (
        <p className={`px-5 py-4 ${mutedText}`}>{failed ? 'Couldn’t load this list. Please refresh the page.' : 'Nobody. To block someone, open the menu in your chat with them.'}</p>
      ) : (
        people.map((p) => (
          <div key={p.blocked_id} className="flex items-center gap-3 px-5 py-3">
            <Avatar name={p.person?.name || 'Student'} photo={p.person?.profile_photo_url ?? null} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-slate-900 dark:text-slate-100">{p.person?.name || 'Student'}</span>
              <span className={`block ${mutedText}`}>Since {formatDate(p.created_at)}</span>
            </span>
            <button type="button" onClick={() => unblock(p)} disabled={busy === p.blocked_id} className="btn-secondary px-3 py-1.5 text-sm">
              {busy === p.blocked_id ? 'Unblocking...' : 'Unblock'}
            </button>
          </div>
        ))
      )}
    </Panel>
  );
}
