// Time labels for chat, like WhatsApp: "14:05" today, "Yesterday", weekday this week, else a date.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function messageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export function dayLabel(iso: string): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / MS_PER_DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return date.toLocaleDateString('en-IN', { weekday: 'long' });
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

// Short label for the conversation list
export function chatTimeLabel(iso: string): string {
  const label = dayLabel(iso);
  return label === 'Today' ? messageTime(iso) : label;
}

export function isSameDay(a: string, b: string): boolean {
  return startOfDay(new Date(a)) === startOfDay(new Date(b));
}

// One row from get_my_chats(). Item fields are null when the listing is gone
// or no longer visible to you.
export type Conversation = {
  listing_id: string;
  other_user_id: string;
  listing_title: string | null;
  listing_photo: string | null;
  listing_price: number | null;
  listing_status: 'active' | 'sold' | 'removed' | null;
  i_am_seller: boolean | null;
  other_user_name: string;
  other_user_photo: string | null;
  last_message: string;
  last_message_mine: boolean;
  last_message_time: string;
  last_message_seen: boolean;
  last_message_deleted: boolean;
  unread_count: number;
  marked_unread: boolean;
  pinned: boolean;
  muted: boolean;
  archived: boolean;
  /** You blocked this person */
  blocked: boolean;
  /** The buyer's offer on this item, if there is one */
  offer_amount: number | null;
  offer_status: 'pending' | 'selected' | 'backup' | 'rejected' | null;
  /** The agreed meet-up, until an hour after it */
  meetup_at: string | null;
  meetup_place: string | null;
};

export type MeetupStatus = 'proposed' | 'accepted' | 'declined' | 'cancelled';

export type ChatMessage = {
  id: string;
  message_text: string;
  sender_id: string;
  recipient_id: string;
  created_at: string;
  photo_path?: string | null;
  // Set when the sender deleted it for both people
  deleted_at?: string | null;
  edited_at?: string | null;
  reply_to?: string | null;
  /** One emoji per person, by user id */
  reactions?: Record<string, string> | null;
  meetup_place?: string | null;
  meetup_at?: string | null;
  meetup_status?: MeetupStatus | null;
  // Only while it is being sent: the photo file (for Retry) and its local preview
  localFile?: File;
  localPreview?: string;
  state?: 'pending' | 'failed';
};

export const MESSAGE_COLUMNS =
  'id, message_text, sender_id, recipient_id, created_at, photo_path, deleted_at, edited_at, reply_to, reactions, meetup_place, meetup_at, meetup_status';
export const MESSAGE_MAX = 1000;
export const CHAT_PHOTOS_AT_ONCE = 5;
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
// The database accepts exactly these (react_to_message)
export const REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '✅'];

// Timestamps come back in slightly different formats from queries and live updates
export const ts = (iso: string) => new Date(iso).getTime();

/** Adds or refreshes messages by id, oldest first, with unsent ones at the end */
export function mergeMessages(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) return list;
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort(
    (a, b) => Number(!!a.state) - Number(!!b.state) || ts(a.created_at) - ts(b.created_at) || (a.id < b.id ? -1 : 1)
  );
}

/** Turns what someone typed into a "contains" search that treats % and _ as plain letters */
export const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The filter for the messages between two people, in either direction */
export const betweenFilter = (a: string, b: string) =>
  `and(sender_id.eq.${a},recipient_id.eq.${b}),and(sender_id.eq.${b},recipient_id.eq.${a})`;

/** "Today, 5:00 pm" */
export function meetupTime(iso: string): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(date) - startOfDay(new Date())) / MS_PER_DAY);
  const day =
    days === 0 ? 'Today'
    : days === 1 ? 'Tomorrow'
    : date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${messageTime(iso)}`;
}

/** A calendar file (.ics) for an agreed meet-up, half an hour long */
export function meetupCalendarFile(place: string, at: string, title: string, url: string): Blob {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const text = (value: string) => value.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\s+/g, ' ');
  const start = new Date(at);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GoodsMandi//Chat//EN', 'BEGIN:VEVENT',
    `UID:${start.getTime()}-${crypto.randomUUID()}@goodsmandi.com`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(new Date(start.getTime() + 30 * 60 * 1000))}`,
    `SUMMARY:${text(title)}`, `LOCATION:${text(place)}`, `DESCRIPTION:${text(url)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, 'TRIGGER:-PT30M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return new Blob([lines.join('\r\n')], { type: 'text/calendar' });
}

// Half-written messages stay on this device until they are sent
const DRAFT_PREFIX = 'gm.draft.';
export const CHAT_DRAFT_EVENT = 'chat-draft';

const draftKey = (me: string, listingId: string, otherId: string) => `${DRAFT_PREFIX}${me}.${listingId}.${otherId}`;

export function readDraft(me: string, listingId: string, otherId: string): string {
  try {
    return window.localStorage.getItem(draftKey(me, listingId, otherId)) ?? '';
  } catch {
    return '';
  }
}

export function saveDraft(me: string, listingId: string, otherId: string, text: string) {
  try {
    const key = draftKey(me, listingId, otherId);
    if (text.trim()) window.localStorage.setItem(key, text);
    else window.localStorage.removeItem(key);
    window.dispatchEvent(new Event(CHAT_DRAFT_EVENT));
  } catch {
    // Private browsing: the draft just isn't kept
  }
}

/** On logout, so the next person on this device doesn't find them */
export function clearDrafts() {
  try {
    Object.keys(window.localStorage)
      .filter((key) => key.startsWith(DRAFT_PREFIX))
      .forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // Nothing was kept
  }
}

// Fired on window after a chat is read, muted, pinned and so on, so the list and navbar badge refresh
export const CHAT_READ_EVENT = 'chat-read';

export const QUICK_REPLY_LIMIT = 8;
export const QUICK_REPLY_MAX = 150;

// Used until someone saves their own
export const QUICK_REPLIES = {
  buyer: [
    'Is this still available?',
    'Is the price negotiable?',
    'Can we meet on campus today?',
    'Where on campus can we meet?',
  ],
  seller: [
    "Yes, it's still available.",
    'When are you free to meet?',
    "Let's meet at the library.",
    "Sorry, it's already sold.",
  ],
};

export const MEETUP_PLACES = ['Library', 'Main gate', 'Food court', 'Hostel reception'];
