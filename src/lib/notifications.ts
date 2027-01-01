// Wording, links and details for rows in the notifications table.
// Kinds are created by database triggers and functions (see the
// 20261113120000_offers_notifications_moderation.sql migration).

import type { SupabaseClient } from '@supabase/supabase-js';
import { isSameDay, meetupTime, messageTime, type MeetupStatus } from '@/lib/chat';
import { formatPrice } from '@/lib/utils';

export type NotificationKind =
  | 'new_offer'
  | 'offer_changed'
  | 'offer_accepted'
  | 'listing_sold'
  | 'backup_chosen'
  | 'deal_cancelled'
  | 'listing_relisted'
  | 'new_message'
  | 'report_reviewed'
  | 'warning_received'
  | 'account_banned'
  | 'account_unbanned'
  | 'listing_removed'
  | 'listing_expired'
  | 'privacy_request_update'
  | 'listing_restored'
  | 'buyer_cancelled_relisted'
  | 'buyer_cancelled_promoted'
  | 'moderator_message'
  | 'meetup_update'
  | 'outbid';

export const NOTIFICATION_COLUMNS =
  'id, kind, listing_id, actor_id, message, read_at, created_at, actor:profiles!actor_id(name), listing:listings(title, photos, status, asking_price)';

/** Something here read notifications: refresh the bell's number and any open list */
export const NOTIFICATIONS_READ_EVENT = 'notifications-read';
/** The database said this person's notifications changed (sent by the navbar) */
export const NOTIFICATIONS_CHANGED_EVENT = 'notifications-changed';

export type AppNotification = {
  id: string;
  kind: NotificationKind;
  listing_id: string | null;
  actor_id: string | null;
  /** Only set for moderator_message */
  message?: string | null;
  read_at: string | null;
  created_at: string;
  actor: { name: string } | null;
  /** Null when the item was sold to someone else, taken down, or there is no item */
  listing: {
    title: string;
    photos?: string[] | null;
    status?: 'active' | 'sold' | 'removed';
    asking_price?: number;
  } | null;
};

export type NotificationCategory = 'selling' | 'buying' | 'chat' | 'account';

export const NOTIFICATION_CATEGORIES: { key: NotificationCategory; label: string }[] = [
  { key: 'selling', label: 'Selling' },
  { key: 'buying', label: 'Buying' },
  { key: 'chat', label: 'Chat' },
  { key: 'account', label: 'Account' },
];

export type NotificationTone = 'good' | 'info' | 'warn' | 'bad' | 'neutral';
export type NotificationIcon =
  | 'bid' | 'trend' | 'check' | 'box' | 'shield' | 'chat' | 'calendar' | 'clock' | 'undo' | 'alert' | 'mail' | 'flag';

type Meta = { category: NotificationCategory; title: string; tone: NotificationTone; icon: NotificationIcon };

const META: Record<NotificationKind, Meta> = {
  new_offer: { category: 'selling', title: 'New bid', tone: 'good', icon: 'bid' },
  offer_changed: { category: 'selling', title: 'Bid changed', tone: 'info', icon: 'bid' },
  listing_expired: { category: 'selling', title: 'Listing expired', tone: 'warn', icon: 'clock' },
  buyer_cancelled_relisted: { category: 'selling', title: 'Buyer cancelled', tone: 'warn', icon: 'undo' },
  buyer_cancelled_promoted: { category: 'selling', title: 'Buyer cancelled, backup steps in', tone: 'warn', icon: 'undo' },
  outbid: { category: 'buying', title: "You've been outbid", tone: 'warn', icon: 'trend' },
  offer_accepted: { category: 'buying', title: 'Bid accepted', tone: 'good', icon: 'check' },
  backup_chosen: { category: 'buying', title: "You're the backup buyer", tone: 'info', icon: 'shield' },
  listing_sold: { category: 'buying', title: 'Sold to someone else', tone: 'neutral', icon: 'box' },
  deal_cancelled: { category: 'buying', title: 'Seller called off the deal', tone: 'bad', icon: 'undo' },
  listing_relisted: { category: 'buying', title: 'Back up for sale', tone: 'info', icon: 'box' },
  new_message: { category: 'chat', title: 'New message', tone: 'info', icon: 'chat' },
  meetup_update: { category: 'chat', title: 'Meet-up plan updated', tone: 'info', icon: 'calendar' },
  report_reviewed: { category: 'account', title: 'Report reviewed', tone: 'neutral', icon: 'flag' },
  warning_received: { category: 'account', title: 'Warning on your account', tone: 'bad', icon: 'alert' },
  account_banned: { category: 'account', title: 'Account restricted', tone: 'bad', icon: 'alert' },
  account_unbanned: { category: 'account', title: 'Restriction lifted', tone: 'good', icon: 'check' },
  listing_removed: { category: 'account', title: 'Listing taken down', tone: 'bad', icon: 'alert' },
  listing_restored: { category: 'account', title: 'Listing back up', tone: 'good', icon: 'check' },
  moderator_message: { category: 'account', title: 'From the GoodsMandi team', tone: 'info', icon: 'mail' },
  privacy_request_update: { category: 'account', title: 'Privacy request update', tone: 'info', icon: 'mail' },
};

// A kind this version of the site doesn't know yet
const FALLBACK_META: Meta = { category: 'account', title: 'Notification', tone: 'neutral', icon: 'mail' };

export const notificationMeta = (kind: NotificationKind): Meta => META[kind] ?? FALLBACK_META;

export const kindsIn = (category: NotificationCategory) =>
  (Object.keys(META) as NotificationKind[]).filter((kind) => META[kind].category === category);

// ---- Rows ------------------------------------------------------------------

/** One row on screen: back-to-back alerts of the same kind about the same person and item show once */
export type NotificationEntry = {
  /** The newest one */
  item: AppNotification;
  /** All of them, newest first */
  ids: string[];
  unread: boolean;
};

const FOLDED: NotificationKind[] = ['new_message', 'offer_changed', 'meetup_update'];

export function collapseNotifications(items: AppNotification[]): NotificationEntry[] {
  const out: NotificationEntry[] = [];
  for (const n of items) {
    const prev = out[out.length - 1];
    if (
      prev &&
      FOLDED.includes(n.kind) &&
      prev.item.kind === n.kind &&
      prev.item.actor_id === n.actor_id &&
      prev.item.listing_id === n.listing_id &&
      prev.unread === !n.read_at &&
      isSameDay(prev.item.created_at, n.created_at)
    ) {
      prev.ids.push(n.id);
      continue;
    }
    out.push({ item: n, ids: [n.id], unread: !n.read_at });
  }
  return out;
}

export function notificationText({ item: n, ids }: NotificationEntry): string {
  const who = n.actor?.name || 'Someone';
  // The item is hidden when it was sold to someone else or taken down
  const item = n.listing?.title ? `"${n.listing.title}"` : 'an item';

  switch (n.kind) {
    case 'new_offer':
      return `${who} bid on ${item}.`;
    case 'offer_changed':
      return `${who} changed their bid on ${item}${ids.length > 1 ? ` ${ids.length} times` : ''}.`;
    case 'outbid':
      return `${who} bid more than you on ${item}.`;
    case 'offer_accepted':
      return `The seller accepted your bid on ${item}. Chat to agree on a time and place to meet.`;
    case 'listing_sold':
      return n.listing?.title ? `${item} went to another buyer.` : 'An item you bid on went to another buyer.';
    case 'backup_chosen':
      return `You get ${item} if the first buyer drops out.`;
    case 'deal_cancelled':
      return n.listing?.title
        ? `The seller called off your purchase of ${item}.`
        : 'The seller called off one of your purchases.';
    case 'listing_relisted':
      return `The sale of ${item} fell through, so your bid is open again.`;
    case 'new_message':
      return `${who} wrote to you about ${item}.`;
    case 'report_reviewed':
      return 'A moderator looked at your report. Thanks for helping keep GoodsMandi safe.';
    case 'warning_received':
      return 'A moderator confirmed a report about you. Three warnings restrict your account.';
    case 'account_banned':
      return 'Your account has been restricted and your listings are hidden.';
    case 'account_unbanned':
      return 'You can use your account as before, and your listings are back up.';
    case 'listing_removed':
      return `A moderator took down ${item}.`;
    case 'listing_expired':
      return n.listing?.status === 'removed'
        ? `${item} came down after 60 days without new bids. You can put it back up.`
        : `${item} came down after 60 days without new bids.`;
    case 'listing_restored':
      return `A moderator put ${item} back up.`;
    case 'buyer_cancelled_relisted':
      return `${who} cancelled their purchase of ${item}, so it went back up for sale.`;
    case 'buyer_cancelled_promoted':
      return `${who} cancelled their purchase of ${item}. Your backup buyer has it now.`;
    case 'meetup_update':
      return `${who} answered or changed your meet-up plan for ${item}.`;
    case 'moderator_message':
      return n.message?.trim() || 'Please check your listings.';
    case 'privacy_request_update':
      return 'We replied to your privacy request.';
    default:
      return 'You have a new notification.';
  }
}

export type NotificationLink = { href: string; label: string };

/** Where a row leads, or null when everything there is to read is already in the row */
export function notificationLink(n: AppNotification, extra?: NotificationExtra): NotificationLink | null {
  const item = n.listing_id ? `/listings/${n.listing_id}` : null;
  const chat = n.listing_id && n.actor_id ? `/chat/${n.listing_id}/${n.actor_id}` : null;
  const open = n.listing?.status === 'active';

  switch (n.kind) {
    case 'new_message':
      return chat ? { href: chat, label: 'Reply' } : { href: '/chat', label: 'Open chats' };
    case 'meetup_update':
      return chat ? { href: chat, label: 'Open chat' } : { href: '/chat', label: 'Open chats' };
    case 'privacy_request_update':
      return { href: '/privacy/request', label: 'Read our reply' };
    case 'report_reviewed':
      return { href: '/reports', label: 'See your reports' };
    case 'warning_received':
    case 'account_banned':
    case 'account_unbanned':
      return { href: '/profile/settings/account', label: 'See your account' };
    case 'moderator_message':
      return item && n.listing ? { href: item, label: 'Open listing' } : null;
  }

  // Its page would only say "not found"
  if (!item || !n.listing) return { href: '/listings', label: 'Browse other items' };

  switch (n.kind) {
    case 'new_offer':
    case 'offer_changed':
      return { href: item, label: open ? 'See bids' : 'Open listing' };
    case 'outbid':
      return { href: item, label: open && !extra?.leading ? 'Raise your bid' : 'Open listing' };
    case 'offer_accepted':
      return chat ? { href: chat, label: 'Chat with the seller' } : { href: item, label: 'Open listing' };
    case 'listing_expired':
      return { href: item, label: n.listing.status === 'removed' ? 'Renew listing' : 'Open listing' };
    default:
      return { href: item, label: 'Open listing' };
  }
}

// ---- Extra details: amounts, the message itself, the meet-up ---------------

/** How things stand now, which can differ from when the notification was sent */
export type NotificationExtra = {
  facts: string[];
  quote?: string;
  /** For "outbid": this person's bid is no longer below the highest */
  leading?: boolean;
};

type BidRow = { listing_id: string; bidder_id: string; bid_amount: number; status: string };
type ChatRow = {
  listing_id: string;
  sender_id: string;
  recipient_id: string;
  message_text: string;
  deleted_at: string | null;
  created_at: string;
  meetup_place: string | null;
  meetup_at: string | null;
  meetup_status: MeetupStatus | null;
};

const THEIR_BID: NotificationKind[] = ['new_offer', 'offer_changed'];
const MY_BID: NotificationKind[] = ['outbid', 'offer_accepted', 'backup_chosen', 'listing_relisted', 'listing_sold'];
const MEETUP_STATE: Record<MeetupStatus, string> = {
  proposed: 'Waiting for an answer',
  accepted: 'Agreed',
  declined: 'Turned down',
  cancelled: 'Called off',
};

const unique = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => !!v))];

/**
 * Looks up what each notification is about, by notification id. Everything here is something
 * the person can already open on the item or in the chat. The list works without it, so a
 * lookup that fails just leaves its details out.
 */
export async function loadNotificationExtras(
  supabase: SupabaseClient,
  me: string,
  items: AppNotification[],
): Promise<Record<string, NotificationExtra>> {
  const aboutBids = items.filter((n) => n.listing_id && (THEIR_BID.includes(n.kind) || MY_BID.includes(n.kind)));
  const outbid = unique(
    items.filter((n) => n.kind === 'outbid' && n.listing?.status === 'active').map((n) => n.listing_id),
  );
  // Only unread messages: once the chat was opened, its last line here would be old news
  const chats = items.filter(
    (n) => n.listing_id && n.actor_id && ((n.kind === 'new_message' && !n.read_at) || n.kind === 'meetup_update'),
  );

  // Null when it couldn't be looked up
  const bidsOf = async (): Promise<BidRow[] | null> => {
    if (aboutBids.length === 0) return [];
    // People see their own bids and the bids on their own items
    const { data } = await supabase
      .from('bids')
      .select('listing_id, bidder_id, bid_amount, status')
      .in('listing_id', unique(aboutBids.map((n) => n.listing_id)))
      .in('bidder_id', unique([me, ...aboutBids.filter((n) => THEIR_BID.includes(n.kind)).map((n) => n.actor_id)]));
    return data as BidRow[] | null;
  };
  const highestOf = async (listing: string): Promise<[string, number | null]> => {
    const { data } = await supabase.rpc('bid_summary', { p_listing: listing });
    return [listing, (data as { highest_bid: number | null }[] | null)?.[0]?.highest_bid ?? null];
  };
  const chatOf = async (): Promise<ChatRow[]> => {
    if (chats.length === 0) return [];
    const { data } = await supabase
      .from('chat_messages')
      .select('listing_id, sender_id, recipient_id, message_text, deleted_at, created_at, meetup_place, meetup_at, meetup_status')
      .in('listing_id', unique(chats.map((n) => n.listing_id)))
      .order('created_at', { ascending: false })
      .limit(300);
    return (data as ChatRow[] | null) ?? [];
  };

  const [bids, highest, messages] = await Promise.all([
    bidsOf().catch(() => null),
    Promise.all(outbid.map((id) => highestOf(id).catch((): [string, null] => [id, null]))).then((rows) => new Map(rows)),
    chatOf().catch(() => []),
  ]);
  const bidBy = new Map((bids ?? []).map((b) => [`${b.listing_id}:${b.bidder_id}`, b]));

  const extras: Record<string, NotificationExtra> = {};
  for (const n of items) {
    const facts: string[] = [];
    const extra: NotificationExtra = { facts };

    if (THEIR_BID.includes(n.kind)) {
      const bid = bidBy.get(`${n.listing_id}:${n.actor_id}`);
      if (bid) facts.push(`Their bid now: ${formatPrice(Number(bid.bid_amount))}`);
      // A bid only disappears when the person withdraws it
      else if (bids && n.actor) facts.push('Bid withdrawn');
      if (n.listing?.asking_price) facts.push(`Your price: ${formatPrice(Number(n.listing.asking_price))}`);
    } else if (MY_BID.includes(n.kind)) {
      const mine = bidBy.get(`${n.listing_id}:${me}`);
      const top = (n.kind === 'outbid' && n.listing_id && highest.get(n.listing_id)) || null;
      if (top !== null) facts.push(`Highest now: ${formatPrice(Number(top))}`);
      if (mine) facts.push(`Your bid: ${formatPrice(Number(mine.bid_amount))}`);
      extra.leading = !!mine && top !== null && Number(mine.bid_amount) >= Number(top);
    } else if (n.listing_id && n.actor_id) {
      const between = messages.filter(
        (m) => m.listing_id === n.listing_id && (m.sender_id === n.actor_id || m.recipient_id === n.actor_id),
      );
      if (n.kind === 'new_message' && !n.read_at) {
        const last = between.find((m) => m.sender_id === n.actor_id && !m.deleted_at);
        // Photos and meet-ups carry plain words here too
        if (last) extra.quote = last.message_text;
      } else if (n.kind === 'meetup_update') {
        const plan = between.find((m) => m.meetup_at && m.meetup_status);
        if (plan?.meetup_at && plan.meetup_status) {
          facts.push(MEETUP_STATE[plan.meetup_status], `${plan.meetup_place}, ${meetupTime(plan.meetup_at)}`);
        }
      }
    }
    if (facts.length > 0 || extra.quote) extras[n.id] = extra;
  }
  return extras;
}

// ---- Times -----------------------------------------------------------------

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Today, Yesterday, Last 7 days, then month and year */
export function dayGroupLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = Math.round((today - day) / MS_PER_DAY);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Last 7 days';
  return date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function groupByDay(entries: NotificationEntry[]): { label: string; entries: NotificationEntry[] }[] {
  const groups: { label: string; entries: NotificationEntry[] }[] = [];
  for (const entry of entries) {
    const label = dayGroupLabel(entry.item.created_at);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}

export function fullTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** "Just now", "5 min ago", "3 h ago", then the clock time under its day, then the date */
export function shortTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const mins = Math.floor((now.getTime() - date.getTime()) / 60000);
  const group = dayGroupLabel(iso, now);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  if (group === 'Today') return `${Math.floor(mins / 60)} h ago`;
  if (group === 'Yesterday') return `Yesterday, ${messageTime(iso)}`;
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}
