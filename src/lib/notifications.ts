// Wording and links for rows in the notifications table.
// Kinds are created by database triggers and functions (see the
// 20261113120000_offers_notifications_moderation.sql migration).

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
  'id, kind, listing_id, actor_id, message, read_at, created_at, actor:profiles!actor_id(name), listing:listings(title, photos)';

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
  listing: { title: string; photos?: string[] | null } | null;
};

export function notificationText(n: AppNotification): string {
  const who = n.actor?.name || 'Someone';
  // The title is hidden when the listing was sold to someone else or removed
  const item = n.listing?.title ? `"${n.listing.title}"` : 'a listing';

  switch (n.kind) {
    case 'new_offer':
      return `${who} bid on ${item}.`;
    case 'offer_changed':
      return `${who} changed their bid on ${item}.`;
    case 'outbid':
      return `${who} bid more than you on ${item}. You can raise your bid.`;
    case 'offer_accepted':
      return `Your bid on ${item} was accepted. Chat with the seller to meet up.`;
    case 'listing_sold':
      return `${item} was sold to someone else.`;
    case 'backup_chosen':
      return `You're the backup buyer for ${item}. You'll get it if the sale falls through.`;
    case 'deal_cancelled':
      return `The seller called off your purchase of ${item}.`;
    case 'listing_relisted':
      return `${item} is back up for sale, and your bid is open again.`;
    case 'new_message':
      return `${who} sent you a message about ${item}.`;
    case 'report_reviewed':
      return 'A moderator reviewed your report. Thanks for helping keep GoodsMandi safe.';
    case 'warning_received':
      return 'You received a warning after a report was confirmed. Three warnings restrict your account.';
    case 'account_banned':
      return 'Your account has been restricted. Your listings are hidden.';
    case 'account_unbanned':
      return 'Your account restriction was lifted. Your listings are back up.';
    case 'listing_removed':
      return `A moderator took down ${item}.`;
    case 'listing_expired':
      return `${item} expired after 60 days without new bids. Open it to renew.`;
    case 'listing_restored':
      return `A moderator put ${item} back up.`;
    case 'buyer_cancelled_relisted':
      return `${who} cancelled their purchase of ${item}. It is back up for sale.`;
    case 'buyer_cancelled_promoted':
      return `${who} cancelled their purchase of ${item}. Your backup buyer has it now.`;
    case 'meetup_update':
      return `${who} answered or changed your meet-up plan for ${item}.`;
    case 'moderator_message':
      return `Message from the GoodsMandi team: ${n.message?.trim() || 'Please check your listings.'}`;
    case 'privacy_request_update':
      return 'There is an update on your privacy request. Open it to read our reply.';
    default:
      return 'You have a new notification.';
  }
}

export function notificationHref(n: AppNotification): string {
  if ((n.kind === 'new_message' || n.kind === 'meetup_update') && n.listing_id && n.actor_id) {
    return `/chat/${n.listing_id}/${n.actor_id}`;
  }
  if (n.kind === 'privacy_request_update') return '/privacy/request';
  if (n.kind === 'report_reviewed') return '/reports';
  if (n.listing_id) return `/listings/${n.listing_id}`;
  return '/profile';
}

// ---- Structure for the notifications list ----

export type NotificationCategory = 'selling' | 'buying' | 'chat' | 'account';

export const NOTIFICATION_CATEGORIES: { key: NotificationCategory; label: string }[] = [
  { key: 'selling', label: 'Selling' },
  { key: 'buying', label: 'Buying' },
  { key: 'chat', label: 'Chat' },
  { key: 'account', label: 'Account' },
];

export type NotificationTone = 'good' | 'info' | 'warn' | 'bad' | 'neutral';
export type NotificationIcon = 'bid' | 'trend' | 'check' | 'tag' | 'shield' | 'chat' | 'calendar' | 'clock' | 'undo' | 'alert' | 'mail' | 'flag';

type Meta = { category: NotificationCategory; title: string; action: string; tone: NotificationTone; icon: NotificationIcon };

const META: Record<NotificationKind, Meta> = {
  new_offer: { category: 'selling', title: 'New bid', action: 'See bids', tone: 'good', icon: 'bid' },
  offer_changed: { category: 'selling', title: 'Bid changed', action: 'See bids', tone: 'info', icon: 'bid' },
  listing_expired: { category: 'selling', title: 'Listing expired', action: 'Renew listing', tone: 'warn', icon: 'clock' },
  buyer_cancelled_relisted: { category: 'selling', title: 'Buyer cancelled', action: 'Open listing', tone: 'warn', icon: 'undo' },
  buyer_cancelled_promoted: { category: 'selling', title: 'Buyer cancelled, backup steps in', action: 'Open listing', tone: 'warn', icon: 'undo' },
  outbid: { category: 'buying', title: "You've been outbid", action: 'Raise your bid', tone: 'warn', icon: 'trend' },
  offer_accepted: { category: 'buying', title: 'Bid accepted', action: 'Open listing', tone: 'good', icon: 'check' },
  backup_chosen: { category: 'buying', title: "You're the backup buyer", action: 'Open listing', tone: 'info', icon: 'shield' },
  listing_sold: { category: 'buying', title: 'Sold to someone else', action: 'Open listing', tone: 'neutral', icon: 'tag' },
  deal_cancelled: { category: 'buying', title: 'Seller called off the deal', action: 'Open listing', tone: 'bad', icon: 'undo' },
  listing_relisted: { category: 'buying', title: 'Back up for sale', action: 'Open listing', tone: 'info', icon: 'tag' },
  new_message: { category: 'chat', title: 'New message', action: 'Reply', tone: 'info', icon: 'chat' },
  meetup_update: { category: 'chat', title: 'Meet-up plan updated', action: 'Open chat', tone: 'info', icon: 'calendar' },
  report_reviewed: { category: 'account', title: 'Report reviewed', action: 'See your reports', tone: 'neutral', icon: 'flag' },
  warning_received: { category: 'account', title: 'Warning on your account', action: 'Open profile', tone: 'bad', icon: 'alert' },
  account_banned: { category: 'account', title: 'Account restricted', action: 'Open profile', tone: 'bad', icon: 'alert' },
  account_unbanned: { category: 'account', title: 'Restriction lifted', action: 'Open profile', tone: 'good', icon: 'check' },
  listing_removed: { category: 'account', title: 'Listing taken down', action: 'Open listing', tone: 'bad', icon: 'alert' },
  listing_restored: { category: 'account', title: 'Listing back up', action: 'Open listing', tone: 'good', icon: 'check' },
  moderator_message: { category: 'account', title: 'From the GoodsMandi team', action: 'Open', tone: 'info', icon: 'mail' },
  privacy_request_update: { category: 'account', title: 'Privacy request update', action: 'Read reply', tone: 'info', icon: 'mail' },
};

const FALLBACK_META: Meta = { category: 'account', title: 'Notification', action: 'Open', tone: 'neutral', icon: 'mail' };

export function notificationMeta(kind: NotificationKind): Meta {
  return META[kind] ?? FALLBACK_META;
}

/** One row on screen: a run of back-to-back messages from the same person about
 *  the same item shows once, with a count. */
export type NotificationEntry = { item: AppNotification; count: number; unread: boolean };

export function collapseNotifications(items: AppNotification[]): NotificationEntry[] {
  const out: NotificationEntry[] = [];
  for (const n of items) {
    const prev = out[out.length - 1];
    if (
      prev &&
      (n.kind === 'new_message' || n.kind === 'offer_changed') &&
      prev.item.kind === n.kind &&
      prev.item.actor_id === n.actor_id &&
      prev.item.listing_id === n.listing_id &&
      sameDay(prev.item.created_at, n.created_at)
    ) {
      prev.count += 1;
      prev.unread = prev.unread || !n.read_at;
      continue;
    }
    out.push({ item: n, count: 1, unread: !n.read_at });
  }
  return out;
}

function sameDay(a: string, b: string): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** Today, Yesterday, This week, then month and year. */
export function dayGroupLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startOfToday) return 'Today';
  if (t >= startOfToday - 86400000) return 'Yesterday';
  if (t >= startOfToday - 6 * 86400000) return 'This week';
  return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function groupByDay(entries: NotificationEntry[]): { label: string; entries: NotificationEntry[] }[] {
  const groups: { label: string; entries: NotificationEntry[] }[] = [];
  for (const e of entries) {
    const label = dayGroupLabel(e.item.created_at);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.entries.push(e);
    else groups.push({ label, entries: [e] });
  }
  return groups;
}

export function fullTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Short time for a row: "5 min", "3 h", "Yesterday", "2 Jan". */
export function shortTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const mins = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  if (dayGroupLabel(iso, now) === 'Yesterday') return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
