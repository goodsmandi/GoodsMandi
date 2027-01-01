// What people can change on the Settings pages. The choices are stored in the user_settings
// table (20270101140000_user_settings.sql); no row means the defaults below.
import type { NotificationKind } from '@/lib/notifications';

export type UserSettings = {
  muted_notifications: NotificationKind[];
  show_listings_publicly: boolean;
  share_read_receipts: boolean;
  default_description: string | null;
  /** "Typing" and "In this chat now" */
  share_activity: boolean;
  /** Your own quick replies in chat. Null means the standard ones. */
  chat_quick_replies: string[] | null;
};

export const SETTINGS_COLUMNS = 'muted_notifications, show_listings_publicly, share_read_receipts, default_description, share_activity, chat_quick_replies';

export const DEFAULT_SETTINGS: UserSettings = {
  muted_notifications: [],
  show_listings_publicly: true,
  share_read_receipts: true,
  default_description: null,
  share_activity: true,
  chat_quick_replies: null,
};

export const DEFAULT_DESCRIPTION_MAX = 120;

type NotificationOption = { kind: NotificationKind; label: string; detail: string };

// The kinds people can turn off. The database refuses any other (see the table's check).
export const OPTIONAL_NOTIFICATIONS: { title: string; options: NotificationOption[] }[] = [
  {
    title: 'Chat',
    options: [
      { kind: 'new_message', label: 'New messages', detail: 'Someone writes to you about an item. The number next to Chat in the menu stays on either way. To silence one chat, use Mute in its menu.' },
    ],
  },
  {
    title: 'When you sell',
    options: [
      { kind: 'new_offer', label: 'New bids', detail: 'A student bids on one of your items.' },
      { kind: 'offer_changed', label: 'Changed bids', detail: 'A buyer raises or lowers a bid they already placed.' },
      { kind: 'listing_expired', label: 'Expired listings', detail: 'An item comes down after 60 days, and you can renew it.' },
    ],
  },
  {
    title: 'When you buy',
    options: [
      { kind: 'outbid', label: 'Someone bids more than you', detail: 'You had the highest bid on an item and another student went above it.' },
      { kind: 'listing_sold', label: 'Sold to someone else', detail: 'An item you bid on goes to another buyer.' },
      { kind: 'listing_relisted', label: 'Back up for sale', detail: 'A sale fell through and your bid is open again.' },
    ],
  },
];

export const OPTIONAL_NOTIFICATION_COUNT = OPTIONAL_NOTIFICATIONS.reduce((n, g) => n + g.options.length, 0);

export const ALWAYS_ON_NOTIFICATIONS = [
  'Your bid is accepted, or you become the backup buyer',
  'A seller or buyer cancels a deal with you',
  'Warnings, restrictions, and listings a moderator takes down or puts back',
  'Messages from the GoodsMandi team, and replies to your reports and privacy requests',
];

export type SettingsSection = { slug: string; label: string; summary: string };

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { slug: 'profile', label: 'Profile', summary: 'Photo, name, year and course' },
  { slug: 'security', label: 'Login and security', summary: 'Password and logged-in devices' },
  { slug: 'notifications', label: 'Notifications', summary: 'Choose what you hear about' },
  { slug: 'privacy', label: 'Privacy and data', summary: 'Who sees what, and your data' },
  { slug: 'selling', label: 'Selling', summary: 'Your usual line for new listings' },
  { slug: 'appearance', label: 'Appearance', summary: 'Light, dark or match your device' },
  { slug: 'help', label: 'Help and rules', summary: 'Get help, report a problem, read the rules' },
  { slug: 'account', label: 'Account', summary: 'Your record, log out, delete account' },
];

// "Chrome on Windows". Null when the login was recorded without a browser name.
export function describeDevice(userAgent: string | null): string | null {
  const ua = userAgent ?? '';
  const system =
    /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /CrOS/.test(ua) ? 'Chromebook'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac'
    : /Linux/.test(ua) ? 'Linux'
    : null;
  // Most browsers also say "Chrome" or "Safari", so the specific names come first
  const browser =
    /EdgA?\/|EdgiOS\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : null;
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system;
}

// Passes the person's browser name on to Supabase when our server talks to it for them
export function userAgentHeader(headers: Pick<Headers, 'get'>): Record<string, string> {
  const userAgent = headers.get('user-agent');
  return userAgent ? { 'User-Agent': userAgent } : {};
}
