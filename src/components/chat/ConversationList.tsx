'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { errorMessage, formatPrice } from '@/lib/utils';
import {
  CHAT_DRAFT_EVENT, CHAT_READ_EVENT, chatTimeLabel, likePattern, meetupTime, readDraft, type Conversation,
} from '@/lib/chat';
import Avatar from './Avatar';
import PopMenu from './PopMenu';
import { Icon, Ticks } from './icons';

type Tab = 'all' | 'unread' | 'buying' | 'selling' | 'archived';

const TABS: { id: Tab; label: string; empty: string }[] = [
  { id: 'all', label: 'All', empty: 'Your chats are all archived.' },
  { id: 'unread', label: 'Unread', empty: "You're all caught up." },
  { id: 'buying', label: 'Buying', empty: "You haven't messaged any sellers yet." },
  { id: 'selling', label: 'Selling', empty: 'No one has messaged you about your items yet.' },
  { id: 'archived', label: 'Archived', empty: 'No archived chats. Archive one from its menu to tidy this list.' },
];

const OFFER_LABELS = { pending: 'Offer', selected: 'Accepted', backup: 'Backup', rejected: 'Not accepted' } as const;

const MESSAGE_HITS = 15;
type MessageHit = { id: string; listing_id: string; sender_id: string; recipient_id: string; message_text: string; created_at: string };

const keyOf = (c: Pick<Conversation, 'listing_id' | 'other_user_id'>) => `${c.listing_id}_${c.other_user_id}`;
const isUnread = (c: Conversation) => c.unread_count > 0 || c.marked_unread;

export default function ConversationList() {
  const pathname = usePathname();
  const router = useRouter();
  const { showToast } = useToast();
  const [supabase] = useState(() => createClient());
  const [me, setMe] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<{ query: string; rows: MessageHit[] }>({ query: '', rows: [] });
  const [tab, setTab] = useState<Tab>('all');
  // Changes when a draft is saved or sent, so the previews are read again
  const [, setDraftVersion] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchConversations = useCallback(async () => {
    try {
      // One row per conversation (listing + other person): pinned first, then newest
      const { data, error } = await supabase.rpc('get_my_chats');
      if (error) {
        console.error('Error fetching conversations:', error.message);
        setFetchError(error.message);
        return;
      }
      setFetchError(null);
      setConversations(
        ((data as Conversation[] | null) ?? []).map((conv) => ({
          ...conv,
          other_user_name: conv.other_user_name || 'Student',
        }))
      );
    } catch (err) {
      console.error('Error fetching conversations:', errorMessage(err));
      setFetchError(errorMessage(err, 'An unexpected error occurred'));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  // Several events can arrive together (a message plus a read mark), so refresh once
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(fetchConversations, 300);
  }, [fetchConversations]);

  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | undefined;
    let cancelled = false;

    supabase.auth.getUser().then(({ data: { user } }) => {
      if (cancelled) return;
      if (!user) {
        setLoading(false);
        return;
      }
      setMe(user.id);
      fetchConversations();

      // Live: messages sent, edited or deleted either way, and the other person reading yours
      channel = supabase
        .channel(`chat-list:${user.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter: `recipient_id=eq.${user.id}` }, scheduleRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter: `sender_id=eq.${user.id}` }, scheduleRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_reads', filter: `other_user_id=eq.${user.id}` }, scheduleRefresh)
        .subscribe();
    });

    // Live updates stop while a phone sleeps, so look again on the way back
    const onVisible = () => {
      if (document.visibilityState === 'visible') scheduleRefresh();
    };
    const onDraft = () => setDraftVersion((v) => v + 1);
    window.addEventListener(CHAT_READ_EVENT, scheduleRefresh);
    window.addEventListener(CHAT_DRAFT_EVENT, onDraft);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener(CHAT_READ_EVENT, scheduleRefresh);
      window.removeEventListener(CHAT_DRAFT_EVENT, onDraft);
      document.removeEventListener('visibilitychange', onVisible);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      if (channel) supabase.removeChannel(channel);
    };
  }, [supabase, fetchConversations, scheduleRefresh]);

  const q = search.trim();

  // Words inside messages too, after a pause in typing
  useEffect(() => {
    if (q.length < 3) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data } = await supabase
        .from('chat_messages')
        .select('id, listing_id, sender_id, recipient_id, message_text, created_at')
        .is('deleted_at', null)
        .ilike('message_text', likePattern(q))
        .order('created_at', { ascending: false })
        .limit(MESSAGE_HITS);
      if (!cancelled) setHits({ query: q, rows: (data as MessageHit[] | null) ?? [] });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [supabase, q]);

  const visible = useMemo(() => {
    const words = q.toLowerCase();
    // A search looks everywhere, archived chats included
    if (words) {
      return conversations.filter(
        (c) => c.other_user_name.toLowerCase().includes(words) || (c.listing_title ?? '').toLowerCase().includes(words)
      );
    }
    return conversations.filter((c) => {
      if (tab === 'archived') return c.archived;
      if (c.archived) return false;
      if (tab === 'unread') return isUnread(c);
      if (tab === 'buying') return c.i_am_seller === false;
      if (tab === 'selling') return c.i_am_seller === true;
      return true;
    });
  }, [conversations, q, tab]);

  const messageHits = useMemo(() => {
    if (q.length < 3 || hits.query !== q || !me) return [];
    const byKey = new Map(conversations.map((c) => [keyOf(c), c]));
    return hits.rows.flatMap((hit) => {
      const other = hit.sender_id === me ? hit.recipient_id : hit.sender_id;
      const conv = byKey.get(`${hit.listing_id}_${other}`);
      return conv ? [{ hit, conv }] : [];
    });
  }, [hits, q, me, conversations]);

  const unreadChats = conversations.filter((c) => isUnread(c) && !c.archived && !c.muted && !c.blocked).length;

  // Shows the change at once, and asks again if saving fails
  const setPref = async (conv: Conversation, shown: Partial<Conversation>, args: Record<string, boolean>) => {
    setConversations((prev) => prev.map((c) => (keyOf(c) === keyOf(conv) ? { ...c, ...shown } : c)));
    const { error } = await supabase.rpc('set_chat_pref', { p_listing: conv.listing_id, p_other: conv.other_user_id, ...args });
    if (error) showToast("Couldn't save that. Please try again.", 'error');
    window.dispatchEvent(new Event(CHAT_READ_EVENT));
  };

  const markRead = async (conv: Conversation) => {
    setConversations((prev) => prev.map((c) => (keyOf(c) === keyOf(conv) ? { ...c, unread_count: 0, marked_unread: false } : c)));
    const { error } = await supabase.rpc('mark_chat_read', { p_listing_id: conv.listing_id, p_other_user_id: conv.other_user_id });
    if (error) showToast("Couldn't save that. Please try again.", 'error');
    window.dispatchEvent(new Event(CHAT_READ_EVENT));
    window.dispatchEvent(new Event('notifications-read'));
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header, search and tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 px-4 pt-4 pb-3 space-y-3">
        <div className="flex items-baseline justify-between">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">Messages</h1>
          {unreadChats > 0 && (
            <span className="text-xs font-medium text-brand-700 dark:text-brand-400">{unreadChats} unread</span>
          )}
        </div>
        <div className="relative">
          <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search people, items or messages"
            aria-label="Search chats"
            className="input-field pl-9 py-2 text-sm"
          />
        </div>
        <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4" role="tablist" aria-label="Filter chats">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                tab === t.id
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800" aria-busy="true">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 p-4">
                <div className="skeleton h-12 w-12 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-4 w-1/3" />
                  <div className="skeleton h-3 w-2/3" />
                </div>
              </div>
            ))}
          </div>
        ) : fetchError ? (
          <div className="px-6 py-12 text-center">
            <h2 className="text-base font-medium text-slate-900 dark:text-white mb-2">Couldn&apos;t load your messages</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-5">Something went wrong on our side.</p>
            <button type="button" onClick={() => { setLoading(true); fetchConversations(); }} className="btn-secondary">
              Try again
            </button>
            <p className="mt-4 text-xs text-slate-400 dark:text-slate-600">{fetchError}</p>
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M8 10h8M8 14h5m-9 6l2.5-3H18a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v14z" />
              </svg>
            </div>
            <h2 className="text-base font-medium text-slate-900 dark:text-white mb-2">No messages yet</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-5 max-w-xs mx-auto">
              When you make an offer or someone makes one on your item, you can chat with them here.
            </p>
            <Link href="/listings" className="btn-primary">
              Browse listings
            </Link>
          </div>
        ) : (
          <>
            {visible.length === 0 && messageHits.length === 0 && (
              <p className="px-6 py-10 text-center text-sm text-slate-600 dark:text-slate-400">
                {q ? `No chats match "${q}".` : TABS.find((t) => t.id === tab)?.empty}
              </p>
            )}
            <ul className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {visible.map((conv) => (
                <ConversationRow
                  key={keyOf(conv)}
                  conv={conv}
                  active={pathname === `/chat/${conv.listing_id}/${conv.other_user_id}`}
                  draft={me ? readDraft(me, conv.listing_id, conv.other_user_id).trim() : ''}
                  onPref={setPref}
                  onRead={markRead}
                  onLeave={() => router.push('/chat')}
                />
              ))}
            </ul>
            {messageHits.length > 0 && (
              <section aria-label="Messages">
                <h2 className="border-y border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-4 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">In messages</h2>
                <ul className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {messageHits.map(({ hit, conv }) => (
                    <li key={hit.id}>
                      <Link href={`/chat/${conv.listing_id}/${conv.other_user_id}?m=${hit.id}`} className="block px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <span className="flex items-baseline justify-between gap-2 text-xs text-slate-500">
                          <span className="truncate">{conv.other_user_name} · {conv.listing_title ?? 'Listing no longer available'}</span>
                          <span className="shrink-0">{chatTimeLabel(hit.created_at)}</span>
                        </span>
                        <span className="line-clamp-2 text-sm text-slate-800 dark:text-slate-200 [overflow-wrap:anywhere]">
                          {hit.sender_id === me && 'You: '}{hit.message_text}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

type RowProps = {
  conv: Conversation;
  active: boolean;
  draft: string;
  onPref: (conv: Conversation, shown: Partial<Conversation>, args: Record<string, boolean>) => void;
  onRead: (conv: Conversation) => void;
  /** Closes the open chat, so it isn't marked as read again straight away */
  onLeave: () => void;
};

function ConversationRow({ conv, active, draft, onPref, onRead, onLeave }: RowProps) {
  const unread = isUnread(conv);
  const quiet = conv.muted || conv.blocked;
  const showDraft = !!draft && !active;

  return (
    <li className={`group relative flex items-center pr-2 transition-colors ${active ? 'bg-brand-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}>
      <Link
        href={`/chat/${conv.listing_id}/${conv.other_user_id}`}
        aria-current={active ? 'page' : undefined}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4"
      >
        {/* Person, with the item photo tucked in the corner */}
        <div className="relative shrink-0">
          <Avatar name={conv.other_user_name} photo={conv.other_user_photo} size="lg" />
          {conv.listing_photo && (
            <span className="absolute -bottom-1 -right-1 h-6 w-6 overflow-hidden rounded-md border-2 border-white dark:border-slate-900 bg-slate-200 dark:bg-slate-700">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={conv.listing_photo} alt="" className="h-full w-full object-cover" />
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className={`flex min-w-0 items-center gap-1 ${unread ? 'font-semibold text-slate-900 dark:text-white' : 'font-medium text-slate-900 dark:text-slate-100'}`}>
              <span className="truncate">{conv.other_user_name}</span>
              {conv.pinned && <span role="img" aria-label="Pinned"><Icon name="pin" className="h-3.5 w-3.5 text-slate-500" /></span>}
              {conv.muted && <span role="img" aria-label="Muted"><Icon name="mute" className="h-3.5 w-3.5 text-slate-500" /></span>}
            </span>
            <span className={`shrink-0 text-xs ${unread && !quiet ? 'font-medium text-brand-700 dark:text-brand-400' : 'text-slate-500'}`}>
              {chatTimeLabel(conv.last_message_time)}
            </span>
          </div>

          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
            <span className="truncate">{conv.listing_title ?? 'Listing no longer available'}</span>
            {conv.offer_amount != null && conv.offer_status ? (
              <span className={`shrink-0 ${conv.offer_status === 'selected' ? 'font-medium text-brand-700 dark:text-brand-400' : 'text-slate-600 dark:text-slate-400'}`}>
                · {OFFER_LABELS[conv.offer_status]} {formatPrice(Number(conv.offer_amount))}
              </span>
            ) : conv.listing_price != null && (
              <span className="shrink-0 text-slate-600 dark:text-slate-400">· {formatPrice(Number(conv.listing_price))}</span>
            )}
            {conv.listing_status === 'sold' && conv.offer_status !== 'selected' && <span className="badge-neutral shrink-0 py-0 text-[10px]">Sold</span>}
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2">
            <p className={`flex min-w-0 items-center gap-1 text-sm ${unread ? 'text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}`}>
              {conv.blocked ? (
                <span className="truncate italic">You blocked this person</span>
              ) : showDraft ? (
                <span className="truncate"><span className="font-medium text-red-600 dark:text-red-400">Draft:</span> {draft}</span>
              ) : (
                <>
                  {conv.last_message_mine && !conv.last_message_deleted && <Ticks seen={conv.last_message_seen} />}
                  <span className={`truncate ${conv.last_message_deleted ? 'italic' : ''}`}>{conv.last_message}</span>
                </>
              )}
            </p>
            {unread && (
              <span
                className={`h-5 min-w-[20px] shrink-0 rounded-full px-1.5 text-center text-[11px] font-semibold leading-5 text-white ${quiet ? 'bg-slate-500' : 'bg-brand-600'}`}
                aria-label={conv.unread_count > 0 ? `${conv.unread_count} unread` : 'Marked as unread'}
              >
                {conv.unread_count > 99 ? '99+' : conv.unread_count || ''}
              </span>
            )}
          </div>
          {conv.meetup_at && conv.meetup_place && (
            <p className="mt-1 flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-brand-400">
              <Icon name="place" className="h-3.5 w-3.5" />
              <span className="truncate">{meetupTime(conv.meetup_at)} · {conv.meetup_place}</span>
            </p>
          )}
        </div>
      </Link>
      <PopMenu
        label={`Options for your chat with ${conv.other_user_name}`}
        buttonClassName="ml-1 shrink-0 rounded-full p-1.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
        items={() => [
          unread
            ? { label: 'Mark as read', icon: 'check', onSelect: () => onRead(conv) }
            : {
                label: 'Mark as unread',
                icon: 'unread',
                onSelect: () => {
                  if (active) onLeave();
                  onPref(conv, { marked_unread: true }, { p_unread: true });
                },
              },
          { label: conv.pinned ? 'Unpin' : 'Pin to the top', icon: 'pin', onSelect: () => onPref(conv, { pinned: !conv.pinned }, { p_pinned: !conv.pinned }) },
          { label: conv.muted ? 'Unmute' : 'Mute notifications', icon: conv.muted ? 'bell' : 'mute', onSelect: () => onPref(conv, { muted: !conv.muted }, { p_muted: !conv.muted }) },
          { label: conv.archived ? 'Move back to chats' : 'Archive', icon: 'archive', onSelect: () => onPref(conv, { archived: !conv.archived }, { p_archived: !conv.archived }) },
        ]}
      />
    </li>
  );
}
