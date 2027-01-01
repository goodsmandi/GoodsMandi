'use client';

// One conversation: a buyer and a seller talking about one item

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { errorMessage, formatPrice } from '@/lib/utils';
import {
  CHAT_READ_EVENT, MESSAGE_COLUMNS, QUICK_REPLIES, betweenFilter, dayLabel, isSameDay, meetupCalendarFile, meetupTime,
  mergeMessages, readDraft, saveDraft, ts, type ChatMessage,
} from '@/lib/chat';
import { PHOTO_ONLY_TEXT, discardChatPhoto, uploadChatPhoto } from '@/lib/chatPhotos';
import ReportModal from '@/components/reports/ReportModal';
import MyOfferActions from '@/components/listings/MyOfferActions';
import Avatar from './Avatar';
import ChatPhotosModal from './ChatPhotosModal';
import ChatSearch from './ChatSearch';
import Composer, { type ComposerHandle, type PickedPhoto } from './Composer';
import ConfirmDialog from './ConfirmDialog';
import MeetupModal from './MeetupModal';
import MessageRow, { canEdit, type MessageActions } from './MessageRow';
import PopMenu from './PopMenu';
import QuickRepliesModal from './QuickRepliesModal';
import SellerOfferBar from './SellerOfferBar';
import { Icon } from './icons';
import { useChatLive } from './useChatLive';

type ListingInfo = {
  title: string;
  photos: string[] | null;
  asking_price: number;
  status: 'active' | 'sold' | 'removed';
  seller_id: string;
};

type ReadRow = { user_id: string; listing_id: string; other_user_id: string; last_read_at: string };

type Dialog =
  | { kind: 'delete' | 'callOff'; msg: ChatMessage }
  | { kind: 'report'; msg: ChatMessage | null }
  | { kind: 'link'; href: string }
  | { kind: 'meetup' | 'photos' | 'replies' | 'block' };

const PAGE = 40;
// Jumping to an old message loads bigger steps, and gives up after this many
const JUMP_PAGE = 200;
const JUMP_STEPS = 20;
const GROUP_GAP_MS = 5 * 60 * 1000;
const NEAR_BOTTOM_PX = 120;
const SAFETY_KEY = 'gm.chat.safetyTipDismissed';
const LISTING_COLUMNS = 'title, photos, asking_price, status, seller_id';

// Messages from the same person a few minutes apart are drawn as one group
function sameGroup(a: ChatMessage | undefined, b: ChatMessage | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.sender_id === b.sender_id &&
    isSameDay(a.created_at, b.created_at) &&
    Math.abs(ts(b.created_at) - ts(a.created_at)) < GROUP_GAP_MS
  );
}

function readSafetyDismissed(): boolean {
  try {
    return window.localStorage.getItem(SAFETY_KEY) === '1';
  } catch {
    return false;
  }
}

const noSubscribe = () => () => {};

function subscribeOnline(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

export default function ChatThread({ listingId, recipientId }: { listingId: string; recipientId: string }) {
  const router = useRouter();
  const wantedMessage = useSearchParams().get('m');
  const { showToast } = useToast();
  const [supabase] = useState(() => createClient());
  const [openedAt] = useState(() => Date.now());

  const [me, setMe] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recipient, setRecipient] = useState<{ name: string | null; profile_photo_url: string | null } | null>(null);
  const [listing, setListing] = useState<ListingInfo | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Messages that are quoted but not loaded, and an agreed meet-up further up
  const [extra, setExtra] = useState<Record<string, ChatMessage>>({});
  const [theirLastRead, setTheirLastRead] = useState<string | null>(null);
  // Where you had read up to before opening this chat, for the "New messages" line
  const [myPreviousRead, setMyPreviousRead] = useState<string | null>(null);

  const [shareActivity, setShareActivity] = useState(false);
  const [savedReplies, setSavedReplies] = useState<string[] | null>(null);
  const [prefs, setPrefs] = useState({ pinned: false, muted: false });
  const [blocked, setBlocked] = useState(false);

  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [searching, setSearching] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dealVersion, setDealVersion] = useState(0);

  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(0);
  const [jump, setJump] = useState<{ id: string } | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  // Hidden on the server, and on the client if it was dismissed before
  const safetyDismissedStored = useSyncExternalStore(noSubscribe, readSafetyDismissed, () => true);
  const [safetyDismissedNow, setSafetyDismissedNow] = useState(false);
  const showSafety = !safetyDismissedStored && !safetyDismissedNow;

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const didInitialScroll = useRef(false);
  const atBottomRef = useRef(true);
  const lastIdRef = useRef<string | null>(null);
  const keepPlace = useRef<{ height: number; top: number } | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const busyOlder = useRef(false);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const between = me ? betweenFilter(me, recipientId) : '';
  const live = useChatLive(supabase, listingId, me, recipientId, shareActivity && !blocked && !loading && !loadError);
  const { clearTyping } = live;

  // ---- Loading -------------------------------------------------------------

  const fetchPage = useCallback(
    async (meId: string, size: number, before?: string) => {
      let query = supabase
        .from('chat_messages')
        .select(MESSAGE_COLUMNS)
        .eq('listing_id', listingId)
        .or(betweenFilter(meId, recipientId))
        .order('created_at', { ascending: false })
        .limit(size);
      if (before) query = query.lt('created_at', before);
      const { data, error } = await query;
      if (error) throw error;
      return ((data ?? []) as ChatMessage[]).reverse();
    },
    [supabase, listingId, recipientId]
  );

  const markRead = useCallback(async () => {
    const { error } = await supabase.rpc('mark_chat_read', { p_listing_id: listingId, p_other_user_id: recipientId });
    if (error) {
      console.error('Error marking chat read:', error.message);
      return;
    }
    // Refresh the chat list, the Chat badge and the notifications bell
    window.dispatchEvent(new Event(CHAT_READ_EVENT));
    window.dispatchEvent(new Event('notifications-read'));
  }, [supabase, listingId, recipientId]);

  // The offer or the sale changed: refresh the item line and the offer bar
  const refreshDeal = useCallback(async () => {
    setDealVersion((v) => v + 1);
    const { data } = await supabase.from('listings').select(LISTING_COLUMNS).eq('id', listingId).maybeSingle();
    if (data) setListing(data as ListingInfo);
    window.dispatchEvent(new Event(CHAT_READ_EVENT)); // the chat list shows the offer too
  }, [supabase, listingId]);

  // Live updates stop while a phone sleeps or the network drops, so look for what was missed
  const catchUp = useCallback(
    async (meId: string) => {
      try {
        const page = await fetchPage(meId, PAGE);
        const known = new Set(messagesRef.current.map((m) => m.id));
        // More arrived than one page holds: start again from the newest instead of leaving a gap
        const gap = known.size > 0 && page.length === PAGE && !page.some((m) => known.has(m.id));
        if (gap) setHasOlder(true);
        setMessages((prev) => mergeMessages(gap ? prev.filter((m) => m.state) : prev, page));
        if (document.visibilityState === 'visible' && page.some((m) => m.sender_id === recipientId && !known.has(m.id))) markRead();
      } catch {
        // Still offline: the next event tries again
      }
    },
    [fetchPage, markRead, recipientId]
  );

  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | undefined;
    let cancelled = false;

    async function load() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || cancelled) return;
        setMe(user.id);

        if (user.id === recipientId) {
          setLoadError("You can't message yourself.");
          return;
        }

        const [recipientRes, listingRes, page, readsRes, settingsRes, prefsRes, blockRes] = await Promise.all([
          supabase.from('profiles').select('name, profile_photo_url').eq('id', recipientId).maybeSingle(),
          supabase.from('listings').select(LISTING_COLUMNS).eq('id', listingId).maybeSingle(),
          fetchPage(user.id, PAGE),
          supabase
            .from('chat_reads')
            .select('user_id, last_read_at')
            .eq('listing_id', listingId)
            .or(`and(user_id.eq.${user.id},other_user_id.eq.${recipientId}),and(user_id.eq.${recipientId},other_user_id.eq.${user.id})`),
          supabase.from('user_settings').select('share_activity, chat_quick_replies').eq('user_id', user.id).maybeSingle(),
          supabase.from('chat_prefs').select('pinned_at, muted').eq('listing_id', listingId).eq('other_user_id', recipientId).maybeSingle(),
          supabase.from('user_blocks').select('blocked_id').eq('blocked_id', recipientId).maybeSingle(),
        ]);
        if (cancelled) return;

        const reads = (readsRes.data ?? []) as Pick<ReadRow, 'user_id' | 'last_read_at'>[];
        setRecipient(recipientRes.data ?? null);
        setListing((listingRes.data as ListingInfo | null) ?? null);
        setMessages(page);
        setHasOlder(page.length === PAGE);
        setMyPreviousRead(reads.find((r) => r.user_id === user.id)?.last_read_at ?? null);
        setTheirLastRead(reads.find((r) => r.user_id === recipientId)?.last_read_at ?? null);
        // If the choice can't be read, stay quiet rather than share it
        setShareActivity(!settingsRes.error && (settingsRes.data?.share_activity ?? true));
        setSavedReplies(settingsRes.data?.chat_quick_replies ?? null);
        setPrefs({ pinned: !!prefsRes.data?.pinned_at, muted: !!prefsRes.data?.muted });
        setBlocked(!!blockRes.data);

        if (page.length > 0) markRead();

        // An agreed meet-up can be further up than the first page
        if (page.length === PAGE) {
          supabase
            .from('chat_messages')
            .select(MESSAGE_COLUMNS)
            .eq('listing_id', listingId)
            .or(betweenFilter(user.id, recipientId))
            .eq('meetup_status', 'accepted')
            .gt('meetup_at', new Date(Date.now() - 60 * 60 * 1000).toISOString())
            .limit(1)
            .maybeSingle()
            .then(({ data }) => {
              const plan = data as ChatMessage | null;
              if (plan && !cancelled) setExtra((prev) => ({ ...prev, [plan.id]: plan }));
            });
        }

        channel = supabase
          .channel(`chat:${listingId}:${[user.id, recipientId].sort().join(':')}`)
          // New messages in this conversation from either side, and later changes to them
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'chat_messages', filter: `listing_id=eq.${listingId}` },
            (payload) => {
              if (payload.eventType === 'DELETE') return;
              const msg = payload.new as ChatMessage;
              const fromThem = msg.sender_id === recipientId && msg.recipient_id === user.id;
              const fromMe = msg.sender_id === user.id && msg.recipient_id === recipientId;
              if (!fromThem && !fromMe) return;
              if (payload.eventType === 'UPDATE') {
                setMessages((prev) => (prev.some((m) => m.id === msg.id) ? mergeMessages(prev, [msg]) : prev));
                setExtra((prev) => (prev[msg.id] ? { ...prev, [msg.id]: msg } : prev));
                return;
              }
              setMessages((prev) => mergeMessages(prev, [msg]));
              if (fromThem) {
                clearTyping();
                if (!atBottomRef.current) setNewBelow((n) => n + 1);
                if (document.visibilityState === 'visible') markRead();
              }
            }
          )
          // The other person opening this chat, for "Seen"
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'chat_reads', filter: `user_id=eq.${recipientId}` },
            (payload) => {
              const row = payload.new as Partial<ReadRow>;
              if (row.listing_id === listingId && row.other_user_id === user.id && row.last_read_at) {
                setTheirLastRead(row.last_read_at);
              }
            }
          )
          // Offers and sales on this item
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
            (payload) => {
              if (payload.new.listing_id === listingId && payload.new.kind !== 'new_message') refreshDeal();
            }
          )
          .subscribe((status) => {
            if (status === 'SUBSCRIBED') catchUp(user.id);
          });
      } catch (err) {
        console.error('Error fetching chat thread:', errorMessage(err));
        if (!cancelled) setLoadError(errorMessage(err, "Couldn't load this chat."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [listingId, recipientId, supabase, fetchPage, markRead, catchUp, refreshDeal, clearTyping]);

  // Coming back to the tab, or back online, counts as reading what arrived meanwhile
  useEffect(() => {
    if (!me || loading) return;
    const onBack = () => {
      if (document.visibilityState !== 'visible') return;
      catchUp(me);
      refreshDeal();
      if (messagesRef.current.some((m) => m.sender_id === recipientId)) markRead();
    };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('online', onBack);
    return () => {
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('online', onBack);
    };
  }, [me, loading, catchUp, refreshDeal, markRead, recipientId]);

  // Quoted messages that aren't loaded
  useEffect(() => {
    const loaded = new Set(messages.map((m) => m.id));
    const missing = [...new Set(messages.map((m) => m.reply_to).filter((id): id is string => !!id && !loaded.has(id) && !extra[id]))];
    if (missing.length === 0) return;
    let cancelled = false;
    supabase.from('chat_messages').select(MESSAGE_COLUMNS).in('id', missing).then(({ data }) => {
      if (cancelled || !data || data.length === 0) return;
      setExtra((prev) => ({ ...prev, ...Object.fromEntries((data as ChatMessage[]).map((m) => [m.id, m])) }));
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, messages, extra]);

  // ---- Scrolling -----------------------------------------------------------

  const toBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const loadOlder = useCallback(async () => {
    const oldest = messagesRef.current.find((m) => !m.state);
    if (!me || !oldest || busyOlder.current) return;
    busyOlder.current = true;
    setLoadingOlder(true);
    try {
      const page = await fetchPage(me, PAGE, oldest.created_at);
      const el = scrollRef.current;
      if (el) keepPlace.current = { height: el.scrollHeight, top: el.scrollTop };
      setHasOlder(page.length === PAGE);
      setMessages((prev) => mergeMessages(prev, page));
    } catch {
      showToast("Couldn't load older messages. Scroll up to try again.", 'error');
    } finally {
      busyOlder.current = false;
      setLoadingOlder(false);
    }
  }, [me, fetchPage, showToast]);

  const jumpTo = useCallback(
    async (id: string) => {
      if (!me) return;
      if (!messagesRef.current.some((m) => m.id === id)) {
        // Load back to it, so the conversation around it has no holes
        let before = messagesRef.current.find((m) => !m.state)?.created_at;
        let older: ChatMessage[] = [];
        let more = true;
        try {
          for (let i = 0; i < JUMP_STEPS && more && !older.some((m) => m.id === id); i++) {
            const page = await fetchPage(me, JUMP_PAGE, before);
            older = [...page, ...older];
            more = page.length === JUMP_PAGE;
            before = page[0]?.created_at ?? before;
          }
        } catch {
          showToast("Couldn't load that message. Please try again.", 'error');
          return;
        }
        setHasOlder(more);
        setMessages((prev) => mergeMessages(prev, older));
        if (!older.some((m) => m.id === id)) return;
      }
      atBottomRef.current = false;
      setJump({ id });
    },
    [me, fetchPage, showToast]
  );

  // First open: jump to the "New messages" line if there is one, else the bottom.
  // After that: stay put when older ones load, and follow new ones if you're at the bottom or sent it.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || loading) return;
    const last = messages[messages.length - 1];
    const isNew = !!last && last.id !== lastIdRef.current;
    lastIdRef.current = last?.id ?? null;
    if (!didInitialScroll.current) {
      didInitialScroll.current = true;
      if (messages.length > 0) el.scrollTop = dividerRef.current ? Math.max(0, dividerRef.current.offsetTop - 80) : el.scrollHeight;
      return;
    }
    if (keepPlace.current) {
      el.scrollTop = el.scrollHeight - keepPlace.current.height + keepPlace.current.top;
      keepPlace.current = null;
      return;
    }
    if (isNew && (atBottomRef.current || last.sender_id === me)) toBottom();
  }, [messages, loading, me, toBottom]);

  useLayoutEffect(() => {
    if (!jump) return;
    const row = scrollRef.current?.querySelector(`[data-message="${CSS.escape(jump.id)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });

    setHighlighted(jump.id);
    const timer = setTimeout(() => setHighlighted(null), 2000);
    return () => clearTimeout(timer);
  }, [jump]);

  // Photos, the typing bubble and the offer bar change the height after the fact: stay at the
  // bottom if you were there
  useEffect(() => {
    if (loading || !contentRef.current || !scrollRef.current) return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) toBottom();
    });
    observer.observe(contentRef.current);
    observer.observe(scrollRef.current);
    return () => observer.disconnect();
  }, [loading, toBottom]);

  // Opened from a search result
  const shownWanted = useRef<string | null>(null);
  useEffect(() => {
    if (!wantedMessage || loading || loadError || !me || shownWanted.current === wantedMessage) return;
    shownWanted.current = wantedMessage;

    void jumpTo(wantedMessage);
  }, [wantedMessage, loading, loadError, me, jumpTo]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    atBottomRef.current = near;
    if (near !== atBottom) setAtBottom(near);
    if (near && newBelow > 0) setNewBelow(0);
    if (el.scrollTop < 200 && hasOlder && !loadingOlder) loadOlder();
  };

  // ---- Sending -------------------------------------------------------------

  const patch = useCallback((id: string, change: Partial<ChatMessage>) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...change } : m)));
  }, []);

  const deliver = useCallback(
    async (msg: ChatMessage) => {
      // A photo goes up first; the message that points at it is added after
      let photoPath: string | null = null;
      if (msg.localFile) {
        try {
          photoPath = await uploadChatPhoto(supabase, msg.sender_id, listingId, msg.localFile);
        } catch (err) {
          console.error('Error uploading chat photo:', errorMessage(err));
          patch(msg.id, { state: 'failed' });
          setSendError(errorMessage(err, "Photo didn't send. Check your connection, then tap Retry."));
          return;
        }
      }

      // The id is made here, so a retry after a lost answer can't send the same message twice
      const { data, error } = await supabase
        .from('chat_messages')
        .insert({
          id: msg.id,
          listing_id: listingId,
          sender_id: msg.sender_id,
          recipient_id: recipientId,
          message_text: msg.message_text,
          ...(photoPath ? { photo_path: photoPath } : {}),
          ...(msg.reply_to ? { reply_to: msg.reply_to } : {}),
        })
        .select(MESSAGE_COLUMNS)
        .single();

      if (error?.code === '23505') {
        if (photoPath) void discardChatPhoto(supabase, photoPath);
        const { data: saved } = await supabase.from('chat_messages').select(MESSAGE_COLUMNS).eq('id', msg.id).maybeSingle();
        if (saved) {
          setMessages((prev) => mergeMessages(prev, [saved as ChatMessage]));
          return;
        }
      }
      if (error || !data) {
        console.error('Error sending message:', errorMessage(error));
        // The file never became a message, so don't leave it behind (Retry uploads again)
        if (photoPath) void discardChatPhoto(supabase, photoPath);
        patch(msg.id, { state: 'failed' });
        setSendError(
          error?.code === '42501'
            ? "You can't send messages in this chat. The item may be gone, or this person isn't taking messages from you."
            : error?.code === 'P0001' ? error.message
            : "Message didn't send. Check your connection, then tap Retry."
        );
        return;
      }
      if (msg.localPreview) URL.revokeObjectURL(msg.localPreview);
      setMessages((prev) => mergeMessages(prev, [data as ChatMessage]));
    },
    [supabase, listingId, recipientId, patch]
  );

  const send = async (text: string, photos: PickedPhoto[]) => {
    if (!me) return;
    live.sendTyping(false);
    setSendError(null);
    const answering = replyTo?.id ?? null;
    setReplyTo(null);
    // Shown straight away; the saved rows take their place as they arrive.
    // With several photos, the words and the reply go with the first.
    const parts: (PickedPhoto | null)[] = photos.length > 0 ? photos : [null];
    const batch = parts.map((photo, i): ChatMessage => ({
      id: crypto.randomUUID(),
      message_text: (i === 0 && text) || PHOTO_ONLY_TEXT,
      sender_id: me,
      recipient_id: recipientId,
      created_at: new Date(Date.now() + i).toISOString(),
      reply_to: i === 0 ? answering : null,
      localFile: photo?.file,
      localPreview: photo?.preview,
      state: 'pending',
    }));
    setMessages((prev) => [...prev, ...batch]);
    for (const msg of batch) await deliver(msg);
  };

  const refetch = useCallback(
    async (id: string) => {
      const { data } = await supabase.from('chat_messages').select(MESSAGE_COLUMNS).eq('id', id).maybeSingle();
      if (data) setMessages((prev) => mergeMessages(prev, [data as ChatMessage]));
    },
    [supabase]
  );

  /** Runs one change on a message that is already shown as done, and puts it back if it fails */
  const change = useCallback(
    async (msg: ChatMessage, shown: Partial<ChatMessage>, fn: string, args: Record<string, unknown>, failed: string) => {
      patch(msg.id, shown);
      const { error } = await supabase.rpc(fn, { p_message: msg.id, ...args });
      if (!error) return true;
      showToast(errorMessage(error, failed), 'error');
      await refetch(msg.id);
      return false;
    },
    [supabase, patch, refetch, showToast]
  );

  const sendMeetup = async (place: string, at: Date): Promise<string | null> => {
    if (!me) return 'Please log in again.';
    const { data, error } = await supabase
      .from('chat_messages')
      .insert({
        listing_id: listingId, sender_id: me, recipient_id: recipientId,
        message_text: 'Meet-up', meetup_place: place, meetup_at: at.toISOString(),
      })
      .select(MESSAGE_COLUMNS)
      .single();
    if (error) return error.code === '42501' ? "You can't send messages in this chat." : errorMessage(error, "Couldn't send that. Please try again.");
    setMessages((prev) => mergeMessages(prev, [data as ChatMessage]));
    return null;
  };

  const downloadCalendar = useCallback(
    (msg: ChatMessage) => {
      const title = `Meet ${recipient?.name || 'a student'}${listing ? ` about ${listing.title}` : ''}`;
      const url = URL.createObjectURL(meetupCalendarFile(msg.meetup_place!, msg.meetup_at!, title, window.location.href.split('?')[0]));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'meet-up.ics';
      link.click();
      URL.revokeObjectURL(url);
    },
    [recipient, listing]
  );

  const answerMeetup = useCallback(
    (msg: ChatMessage, answer: 'accepted' | 'declined' | 'cancelled') => {
      if (answer === 'cancelled' && msg.meetup_status === 'accepted') setDialog({ kind: 'callOff', msg });
      else void change(msg, { meetup_status: answer }, 'answer_meetup', { p_answer: answer }, "Couldn't save your answer. Please try again.")
        // A yes can replace an older plan
        .then(() => {
          if (me && answer === 'accepted') void catchUp(me);
        });
    },
    [change, catchUp, me]
  );

  const actions: MessageActions = useMemo(
    () => ({
      reply: (msg) => {
        setEditing(null);
        setReplyTo(msg);
      },
      react: (msg, emoji) => {
        if (!me) return;
        const reactions = { ...msg.reactions };
        if (emoji) reactions[me] = emoji;
        else delete reactions[me];
        void change(msg, { reactions }, 'react_to_message', { p_emoji: emoji }, "Couldn't save your reaction.");
      },
      copy: (msg) => {
        navigator.clipboard.writeText(msg.message_text).then(
          () => showToast('Copied', 'success'),
          () => showToast("Couldn't copy that.", 'error')
        );
      },
      edit: (msg) => {
        setReplyTo(null);
        setEditing(msg);
      },
      remove: (msg) => setDialog({ kind: 'delete', msg }),
      report: (msg) => setDialog({ kind: 'report', msg }),
      retry: (msg) => {
        setSendError(null);
        const again: ChatMessage = { ...msg, created_at: new Date().toISOString(), state: 'pending' };
        setMessages((prev) => mergeMessages(prev, [again]));
        void deliver(again);
      },
      discard: (msg) => {
        if (msg.localPreview) URL.revokeObjectURL(msg.localPreview);
        setMessages((prev) => prev.filter((m) => m.id !== msg.id));
        setSendError(null);
      },
      jumpTo,
      openLink: (href) => setDialog({ kind: 'link', href }),
      answerMeetup,
      suggestMeetup: () => setDialog({ kind: 'meetup' }),
      calendar: downloadCalendar,
    }),
    [me, change, deliver, jumpTo, answerMeetup, downloadCalendar, showToast]
  );

  const saveEdit = (msg: ChatMessage, text: string) => {
    setEditing(null);
    if (text === msg.message_text) return;
    void change(msg, { message_text: text, edited_at: new Date().toISOString() }, 'edit_chat_message', { p_text: text }, "Couldn't save your change. Please try again.");
  };

  // ---- Choices about the chat ----------------------------------------------

  const setPref = async (args: Record<string, boolean>, done: string): Promise<boolean> => {
    const { error } = await supabase.rpc('set_chat_pref', { p_listing: listingId, p_other: recipientId, ...args });
    showToast(error ? errorMessage(error, "Couldn't save that. Please try again.") : done, error ? 'error' : 'success');
    window.dispatchEvent(new Event(CHAT_READ_EVENT));
    return !error;
  };

  const toggle = async (key: 'pinned' | 'muted') => {
    const next = !prefs[key];
    const words = key === 'pinned' ? (next ? 'Pinned to the top' : 'Unpinned') : next ? 'Muted. No notifications from this chat.' : 'Notifications are back on for this chat';
    if (await setPref({ [`p_${key}`]: next }, words)) setPrefs((p) => ({ ...p, [key]: next }));
  };

  const leaveWith = async (args: Record<string, boolean>, done: string) => {
    if (await setPref(args, done)) router.push('/chat');
  };

  const setBlock = async (on: boolean) => {
    if (!me) return;
    const { error } = on
      ? await supabase.from('user_blocks').insert({ blocker_id: me, blocked_id: recipientId })
      : await supabase.from('user_blocks').delete().eq('blocked_id', recipientId);
    if (error && error.code !== '23505') {
      showToast("Couldn't save that. Please try again.", 'error');
      return;
    }
    setBlocked(on);
    setReplyTo(null);
    setEditing(null);
    showToast(on ? `${displayName} is blocked` : `${displayName} is unblocked`, 'success');
    window.dispatchEvent(new Event(CHAT_READ_EVENT));
  };

  const saveReplies = async (replies: string[] | null): Promise<boolean> => {
    if (!me) return false;
    const { error } = await supabase.from('user_settings').upsert({ user_id: me, chat_quick_replies: replies }, { onConflict: 'user_id' });
    if (!error) setSavedReplies(replies);
    return !error;
  };

  const dismissSafety = () => {
    setSafetyDismissedNow(true);
    try {
      window.localStorage.setItem(SAFETY_KEY, '1');
    } catch {
      // Private browsing: the tip just shows again next time
    }
  };

  // ---- Drawing -------------------------------------------------------------

  const displayName = recipient?.name || 'Student';
  const recipientPhoto = recipient?.profile_photo_url ?? null;
  const iAmSeller = !!listing && listing.seller_id === me;
  const listingPhoto = listing?.photos?.[0] ?? null;
  const ready = !loading && !loadError && !!me;
  const canWrite = ready && !blocked;

  // First message from them that arrived after you last looked
  const firstUnreadIndex = myPreviousRead
    ? messages.findIndex((m) => m.sender_id === recipientId && !m.state && ts(m.created_at) > ts(myPreviousRead))
    : -1;

  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const plan = useMemo(
    () =>
      [...messages, ...Object.values(extra).filter((m) => !byId.has(m.id))]
        .filter((m) => m.meetup_status === 'accepted' && m.meetup_at && ts(m.meetup_at) > openedAt - 60 * 60 * 1000)
        .sort((a, b) => ts(a.meetup_at!) - ts(b.meetup_at!))[0] ?? null,
    [messages, extra, byId, openedAt]
  );

  const lastMessage = messages[messages.length - 1];
  // "Still available?" makes no sense once it's sold, nor "already sold" before
  const sold = listing?.status === 'sold';
  const standardReplies = QUICK_REPLIES[iAmSeller ? 'seller' : 'buyer'].filter((reply) => !(sold ? /available|negotiable/ : /sold/).test(reply));
  const quickReplies = savedReplies ?? standardReplies;

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden glass-card"
      onDragOver={(e) => {
        if (!canWrite || editing || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!dragging) return;
        e.preventDefault();
        setDragging(false);
        composerRef.current?.addFiles([...e.dataTransfer.files]);
      }}
    >
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 px-3 py-2.5 sm:px-4">
        <Link href="/chat" className="rounded-md p-1.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white lg:hidden" aria-label="Back to messages">
          <Icon name="back" className="h-5 w-5" />
        </Link>
        {loading ? (
          <div className="flex flex-1 items-center gap-3">
            <div className="skeleton h-10 w-10 rounded-full" />
            <div className="skeleton h-4 w-32" />
          </div>
        ) : (
          <Link href={`/profile/${recipientId}`} className="group flex min-w-0 flex-1 items-center gap-3">
            <span className="relative">
              <Avatar name={displayName} photo={recipientPhoto} />
              {live.present && <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-brand-500 dark:border-slate-900" />}
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
                <span className="truncate group-hover:underline">{displayName}</span>
                {prefs.muted && <Icon name="mute" className="h-3.5 w-3.5 text-slate-500" />}
              </span>
              <span className={`block truncate text-xs ${live.typing || live.present ? 'text-brand-700 dark:text-brand-400' : 'text-slate-500'}`} aria-live="polite">
                {live.typing ? 'Typing...' : live.present ? 'In this chat now' : listing ? (iAmSeller ? 'Interested in your item' : 'Seller') : 'View profile'}
              </span>
            </span>
          </Link>
        )}
        {ready && messages.length > 0 && (
          <button type="button" onClick={() => setSearching((on) => !on)} aria-pressed={searching} className="rounded-full p-2 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white" aria-label="Search in this chat" title="Search in this chat">
            <Icon name="search" className="h-5 w-5" />
          </button>
        )}
        {ready && (
          <PopMenu
            label="Chat options"
            iconClassName="h-5 w-5"
            buttonClassName="rounded-full p-2 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
            items={() => [
              messages.length > 0 && { label: 'Photos in this chat', icon: 'photo', onSelect: () => setDialog({ kind: 'photos' }) },
              messages.length > 0 && { label: prefs.pinned ? 'Unpin' : 'Pin to the top', icon: 'pin', onSelect: () => toggle('pinned') },
              messages.length > 0 && { label: prefs.muted ? 'Unmute' : 'Mute notifications', icon: prefs.muted ? 'bell' : 'mute', onSelect: () => toggle('muted') },
              messages.length > 0 && { label: 'Mark as unread', icon: 'unread', onSelect: () => leaveWith({ p_unread: true }, 'Marked as unread') },
              messages.length > 0 && { label: 'Archive', icon: 'archive', onSelect: () => leaveWith({ p_archived: true }, 'Archived. A new message brings it back.') },
              { label: blocked ? `Unblock ${displayName}` : `Block ${displayName}`, icon: 'block', danger: !blocked, onSelect: () => (blocked ? setBlock(false) : setDialog({ kind: 'block' })) },
              { label: 'Report this chat', icon: 'flag', danger: true, onSelect: () => setDialog({ kind: 'report', msg: null }) },
            ]}
          />
        )}
      </div>

      {searching && ready && <ChatSearch supabase={supabase} listingId={listingId} between={between} onShow={jumpTo} onClose={() => setSearching(false)} />}

      {/* The item being discussed */}
      {ready && (
        listing ? (
          <Link
            href={`/listings/${listingId}`}
            className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-3 py-2 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/40 sm:px-4"
          >
            <span className="h-9 w-9 shrink-0 overflow-hidden rounded-md sm:h-11 sm:w-11 border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800">
              {listingPhoto && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={listingPhoto} alt="" className="h-full w-full object-cover" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-slate-900 dark:text-slate-100">{listing.title}</span>
              <span className="block text-sm text-brand-700 dark:text-brand-400">{formatPrice(Number(listing.asking_price))}</span>
            </span>
            <span className={`shrink-0 ${listing.status === 'active' ? 'badge-success' : listing.status === 'sold' ? 'badge-neutral' : 'badge-danger'}`}>
              {listing.status === 'active' ? 'Available' : listing.status === 'sold' ? 'Sold' : 'Removed'}
            </span>
            <Icon name="forward" className="h-4 w-4 text-slate-500" />
          </Link>
        ) : (
          <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-4 py-2.5 text-sm text-slate-500">
            This listing is no longer available.
          </div>
        )
      )}

      {/* The offer: a buyer makes, changes or withdraws it; a seller accepts it */}
      {canWrite && listing && !iAmSeller && <MyOfferActions key={`buyer-${dealVersion}`} listingId={listingId} compact canOffer onChange={refreshDeal} />}
      {ready && listing && iAmSeller && (
        <SellerOfferBar key={`seller-${dealVersion}`} listingId={listingId} buyerId={recipientId} buyerName={displayName} askingPrice={Number(listing.asking_price)} listingStatus={listing.status} onChange={refreshDeal} />
      )}

      {/* The meet-up you both agreed to */}
      {ready && plan && (
        <button
          type="button"
          onClick={() => jumpTo(plan.id)}
          className="flex w-full items-center gap-2 border-b border-slate-200 dark:border-slate-800 bg-brand-50 dark:bg-brand-500/10 px-3 py-2 text-left text-sm text-slate-800 dark:text-slate-200 sm:px-4"
        >
          <Icon name="place" className="h-4 w-4 text-brand-700 dark:text-brand-400" />
          <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{meetupTime(plan.meetup_at!)}</b> · {plan.meetup_place}</span>
          <Icon name="forward" className="h-4 w-4 text-slate-500" />
        </button>
      )}

      {/* Messages */}
      <div className="relative min-h-0 flex-1">
        <div ref={scrollRef} onScroll={onScroll} className="relative h-full overflow-y-auto overflow-x-hidden bg-slate-50 dark:bg-slate-950/40 px-3 py-4 [overflow-anchor:none] sm:px-4">
          <div ref={contentRef} className={messages.length === 0 && !loading ? 'h-full' : ''}>
            {loadingOlder && <p className="pb-2 text-center text-xs text-slate-500" role="status">Loading older messages...</p>}
            {showSafety && ready && (
              <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-500/20 bg-amber-50 dark:bg-amber-500/5 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-200/90">
                <Icon name="shield" className="mt-0.5 h-4 w-4 text-amber-600 dark:text-amber-400" />
                <p className="flex-1">Meet in a public spot on campus and check the item before you pay. Never pay in advance.</p>
                <button type="button" onClick={dismissSafety} className="shrink-0 rounded p-0.5 text-amber-700/80 dark:text-amber-300/70 hover:text-amber-800 dark:hover:text-amber-200" aria-label="Dismiss safety tip">
                  <Icon name="close" />
                </button>
              </div>
            )}

            {loading ? (
              <div className="space-y-3" aria-busy="true">
                <div className="skeleton h-9 w-1/2" />
                <div className="skeleton ml-auto h-9 w-2/5" />
                <div className="skeleton h-9 w-1/3" />
              </div>
            ) : loadError || !me ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-slate-600 dark:text-slate-400">{loadError ?? 'Log in to see this chat.'}</div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <Avatar name={displayName} photo={recipientPhoto} size="lg" />
                <p className="mt-3 text-slate-800 dark:text-slate-200">Say hi to {displayName}</p>
                <p className="mt-1 text-sm text-slate-500">Agree on a price, then a time and a place on campus to meet.</p>
              </div>
            ) : (
              messages.map((msg, index) => {
                const previous = messages[index - 1];
                const newDay = !previous || !isSameDay(previous.created_at, msg.created_at);
                const showDivider = index === firstUnreadIndex && index > 0;
                return (
                  <Fragment key={msg.id}>
                    {newDay && (
                      <div className="flex justify-center py-2">
                        <span className="rounded-full border border-slate-200 dark:border-transparent bg-white dark:bg-slate-800 px-3 py-0.5 text-xs text-slate-600 dark:text-slate-400">{dayLabel(msg.created_at)}</span>
                      </div>
                    )}
                    {showDivider && (
                      <div ref={dividerRef} className="my-3 flex items-center gap-3" role="separator">
                        <span className="h-px flex-1 bg-brand-500/30" />
                        <span className="text-xs font-medium text-brand-700 dark:text-brand-400">New messages</span>
                        <span className="h-px flex-1 bg-brand-500/30" />
                      </div>
                    )}
                    <MessageRow
                      msg={msg}
                      me={me}
                      otherName={displayName}
                      otherPhoto={recipientPhoto}
                      startsGroup={newDay || showDivider || !sameGroup(previous, msg)}
                      endsGroup={!sameGroup(msg, messages[index + 1]) || index + 1 === firstUnreadIndex}
                      seen={msg.sender_id === me && !msg.state && !!theirLastRead && ts(theirLastRead) >= ts(msg.created_at)}
                      quoted={msg.reply_to ? byId.get(msg.reply_to) ?? extra[msg.reply_to] : undefined}
                      highlighted={highlighted === msg.id}
                      canWrite={canWrite}
                      openedAt={openedAt}
                      actions={actions}
                    />
                  </Fragment>
                );
              })
            )}
            {live.typing && (
              <div className="mt-3 flex items-end gap-2" aria-hidden="true">
                <Avatar name={displayName} photo={recipientPhoto} size="sm" />
                <span className="flex gap-1 rounded-2xl rounded-bl-sm border border-slate-200 dark:border-transparent bg-white dark:bg-slate-800 px-3.5 py-3">
                  {[0, 150, 300].map((delay) => (
                    <span key={delay} className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 motion-reduce:animate-none" style={{ animationDelay: `${delay}ms` }} />
                  ))}
                </span>
              </div>
            )}
          </div>
        </div>
        {!atBottom && ready && (
          <button
            type="button"
            onClick={() => toBottom(true)}
            className="absolute bottom-3 right-4 flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 shadow-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label={newBelow > 0 ? `Go to ${newBelow} new messages` : 'Go to the latest message'}
          >
            <Icon name="down" />
            {newBelow > 0 && `${newBelow} new`}
          </button>
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-slate-200 dark:border-slate-800 px-3 py-3 sm:px-4">
        {blocked ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-300">
            <span>You blocked {displayName}. Neither of you can send messages.</span>
            <button type="button" onClick={() => setBlock(false)} className="btn-secondary px-3 py-1.5 text-sm">Unblock</button>
          </div>
        ) : (
          <>
            {!loadError && (
              <p role="note" className="mb-2 flex items-center gap-2 rounded-md border border-amber-300/70 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/[0.06] px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200/90">
                <Icon name="lock" className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <span>
                  <span className="font-semibold">Stay safe:</span> never share your phone number or personal information in chat.
                </span>
              </p>
            )}
            {!online && <p className="mb-2 text-sm text-slate-600 dark:text-slate-400" role="status">You&apos;re offline. New messages show up when you&apos;re back.</p>}
            <Composer
              key={editing ? `edit-${editing.id}` : ready ? 'write' : 'waiting'}
              ref={composerRef}
              initialText={editing ? editing.message_text : ready ? readDraft(me, listingId, recipientId) : ''}
              disabled={!ready}
              otherName={displayName}
              me={me}
              replyTo={replyTo}
              editing={editing}
              quickReplies={quickReplies}
              showQuickReplies={ready && (!lastMessage || lastMessage.sender_id !== me)}
              error={sendError}
              onError={setSendError}
              onDraft={(text) => me && saveDraft(me, listingId, recipientId, text)}
              onTyping={live.sendTyping}
              onSend={send}
              onSaveEdit={saveEdit}
              onCancelContext={() => {
                setReplyTo(null);
                setEditing(null);
              }}
              onEditLast={() => {
                const mine = [...messages].reverse().find((m) => m.sender_id === me);
                if (mine && canEdit(mine, me)) actions.edit(mine);
              }}
              onMeetup={() => setDialog({ kind: 'meetup' })}
              onEditReplies={() => setDialog({ kind: 'replies' })}
            />
          </>
        )}
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-brand-500 bg-white/85 dark:bg-slate-900/85 text-lg font-medium text-slate-900 dark:text-white">
          Drop photos to send them
        </div>
      )}

      {/* Dialogs */}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog title="Delete this message?" confirmLabel="Delete for everyone" danger onClose={() => setDialog(null)}
          onConfirm={() => change(dialog.msg, { message_text: 'This message was deleted', photo_path: null, reactions: {}, meetup_at: null, meetup_place: null, meetup_status: null, deleted_at: new Date().toISOString() }, 'delete_chat_message', {}, "Couldn't delete that message. Please try again.")}>
          <p>It disappears for both of you. {displayName} will see that a message was deleted. This can&apos;t be undone.</p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'callOff' && (
        <ConfirmDialog title="Call off the meet-up?" confirmLabel="Call it off" danger onClose={() => setDialog(null)}
          onConfirm={() => change(dialog.msg, { meetup_status: 'cancelled' }, 'answer_meetup', { p_answer: 'cancelled' }, "Couldn't save that. Please try again.")}>
          <p>{displayName} is told. You can suggest another time after this.</p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'block' && (
        <ConfirmDialog title={`Block ${displayName}?`} confirmLabel="Block" danger onClose={() => setDialog(null)} onConfirm={() => setBlock(true)}>
          <p>Neither of you can message the other, in any chat, and they can&apos;t make offers on your items. They aren&apos;t told.</p>
          <p>A sale you already agreed stays as it is. If {displayName} did something wrong, report the chat too.</p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'link' && (
        <ConfirmDialog title="Open this link?" confirmLabel="Open link" onClose={() => setDialog(null)} onConfirm={() => window.open(dialog.href, '_blank', 'noopener,noreferrer')}>
          <p>It leaves GoodsMandi and goes to <b className="[overflow-wrap:anywhere]">{new URL(dialog.href).host}</b>.</p>
          <p>Don&apos;t log in, pay, or enter an OTP on a page someone sent you.</p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'meetup' && (
        <MeetupModal otherName={displayName} current={plan ? { place: plan.meetup_place!, at: plan.meetup_at! } : null} onSend={sendMeetup} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'photos' && <ChatPhotosModal supabase={supabase} listingId={listingId} between={between} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'replies' && <QuickRepliesModal replies={quickReplies} custom={savedReplies !== null} onSave={saveReplies} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'report' && (
        <ReportModal
          isOpen
          onClose={() => setDialog(null)}
          reportedUserId={recipientId}
          reportedListingId={listingId}
          subject={dialog.msg ? 'message' : 'chat'}
          reportedMessage={dialog.msg ? { id: dialog.msg.id, text: dialog.msg.message_text, hasPhoto: !!dialog.msg.photo_path } : undefined}
        />
      )}
    </div>
  );
}
