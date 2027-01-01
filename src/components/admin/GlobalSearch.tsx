'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { adminError } from '@/lib/admin';
import { IconSearch } from '@/components/admin/icons';

type Results = {
  users: { id: string; name: string; email: string; banned: boolean }[];
  listings: { id: string; title: string; status: string; seller: string }[];
};
type Hit = { key: string; group: string; label: string; detail: string; href: string };

const PAGES: Hit[] = [
  { key: 'p1', group: 'Go to', label: 'Reports waiting', detail: '', href: '/admin/reports' },
  { key: 'p2', group: 'Go to', label: 'Flagged listings', detail: '', href: '/admin/listings?filter=flagged' },
  { key: 'p3', group: 'Go to', label: 'New students this week', detail: '', href: '/admin/users?filter=new' },
  { key: 'p4', group: 'Go to', label: 'Listings with no offers', detail: '', href: '/admin/listings?filter=quiet' },
  { key: 'p5', group: 'Go to', label: 'Privacy requests', detail: '', href: '/admin/privacy' },
  { key: 'p6', group: 'Go to', label: 'Activity log', detail: '', href: '/admin/activity' },
];

// Finds a student or an item from any admin page. Opens with Ctrl+K (Cmd+K on a Mac) too.
export default function GlobalSearch() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((was) => !was);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-600 shadow-sm transition-colors hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:shadow-none dark:hover:border-slate-600 sm:w-72"
      >
        <IconSearch className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">Find a student or item</span>
        <kbd className="hidden rounded border border-slate-300 px-1.5 text-xs text-slate-500 dark:border-slate-700 sm:inline">Ctrl K</kbd>
      </button>
      {open && <SearchBox onClose={() => setOpen(false)} />}
    </>
  );
}

function SearchBox({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ term: string; hits: Hit[]; error: string | null } | null>(null);
  const [chosen, setChosen] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const term = text.trim();

  useEffect(() => {
    if (term.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc('admin_search', { p_query: term });
      if (cancelled) return;
      const r = data as Results | null;
      setChosen(0);
      setFound({
        term,
        error: error ? adminError(error, "Search didn't work. Please try again.") : null,
        hits: r ? [
          ...r.users.map((u) => ({ key: u.id, group: 'Students', label: u.name, detail: u.email + (u.banned ? ' · banned' : ''), href: `/admin/users/${u.id}` })),
          ...r.listings.map((l) => ({ key: l.id, group: 'Items', label: l.title, detail: `${l.status} · ${l.seller}`, href: `/admin/listings?item=${l.id}` })),
        ] : [],
      });
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [supabase, term]);

  const searching = term.length >= 2;
  const hits = searching ? (found?.hits ?? []) : PAGES;

  const go = (hit: Hit | undefined) => {
    if (!hit) return;
    onClose();
    router.push(hit.href);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'Enter') { e.preventDefault(); go(hits[chosen]); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length > 0) {
      e.preventDefault();
      const next = (chosen + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
      setChosen(next);
      listRef.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Find a student or item">
      <div className="fixed inset-0 bg-slate-900/40 dark:bg-black/60" onClick={onClose} aria-hidden="true" />
      <div className="glass-card relative w-full max-w-xl overflow-hidden shadow-2xl" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 dark:border-slate-800">
          <IconSearch className="h-5 w-5 shrink-0 text-slate-500" />
          <input
            autoFocus
            type="search"
            value={text}
            onChange={(e) => { setText(e.target.value); setChosen(0); }}
            placeholder="Name, college email or item title"
            aria-label="Name, college email or item title"
            className="min-w-0 flex-1 bg-transparent py-4 text-slate-900 placeholder:text-slate-500 focus:outline-none dark:text-slate-100"
          />
          <button type="button" onClick={onClose} className="btn-ghost px-2 py-1 text-xs">Close</button>
        </div>
        <ul ref={listRef} className="max-h-[50vh] overflow-y-auto p-2" aria-live="polite">
          {hits.map((hit, i) => (
            <li key={hit.key}>
              {(i === 0 || hits[i - 1].group !== hit.group) && <p className="px-3 pb-1 pt-2 text-xs font-medium text-slate-500">{hit.group}</p>}
              <button
                type="button"
                data-index={i}
                onClick={() => go(hit)}
                onMouseMove={() => setChosen(i)}
                className={`flex w-full items-baseline justify-between gap-3 rounded-md px-3 py-2 text-left text-sm ${i === chosen ? 'bg-slate-100 dark:bg-slate-800' : ''}`}
              >
                <span className="min-w-0 truncate font-medium text-slate-900 dark:text-slate-100">{hit.label}</span>
                <span className="min-w-0 truncate text-xs text-slate-500">{hit.detail}</span>
              </button>
            </li>
          ))}
          {searching && hits.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-slate-600 dark:text-slate-400">
              {found?.error ?? (found?.term === term ? 'Nothing matches.' : 'Searching...')}
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
