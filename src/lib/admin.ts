// Shared by the admin panel screens.
import { errorMessage } from '@/lib/utils';

export type DayCount = { day: string; n: number };

export type Dashboard = {
  users: { total: number; new_7d: number; new_prev_7d?: number; banned: number; admins: number };
  listings: { active: number; sold: number; removed: number; flagged: number; new_7d: number; new_prev_7d?: number };
  offers: { total: number; pending: number; new_7d: number; new_prev_7d?: number };
  messages: { total: number; last_24h: number };
  reports: { pending: number };
  privacy: { open_requests: number; overdue_requests: number; open_incidents: number };
  signups_by_day: DayCount[];
  listings_by_day: DayCount[];
};

export type Counts = {
  users: Record<UserFilter, number>;
  listings: Record<ListingFilter, number>;
  reports: Record<ReportStatus | 'all' | 'overdue', number>;
  admins: { id: string; name: string }[];
};

export type UserFilter = 'all' | 'new' | 'reported' | 'warned' | 'banned' | 'inactive' | 'admins';
export type ListingFilter = 'all' | 'active' | 'flagged' | 'reported' | 'quiet' | 'sold' | 'removed' | 'expired';
export type ReportStatus = 'pending' | 'confirmed' | 'dismissed';

export type WorkItem = {
  kind: 'report' | 'privacy' | 'incident' | 'flagged';
  id: string;
  title: string;
  detail: string;
  created_at: string;
  due_at: string | null;
  total_count: number;
};

export type Insights = {
  days: number;
  step: number;
  series: Record<'signups' | 'listings' | 'offers' | 'messages', DayCount[]>;
  totals: Record<'signups' | 'listings' | 'offers' | 'messages', { now: number; prev: number }>;
  logged_in: number;
  funnel: { posted: number; got_offer: number; sold: number };
  quiet_listings: number;
  unanswered_offers: number;
  categories: { category: string; active: number; sold: number; avg_price: number | null }[];
};

// Ready-made reasons, so the log stays consistent and nobody types the same thing twice
export const REMOVE_REASONS = ['Prohibited item', 'Scam or fake listing', 'Misleading photos or description', 'Duplicate listing', 'Offensive content'];
export const BAN_REASONS = ['Scamming students', 'Harassment or threats', 'Repeated no-shows', 'Selling prohibited items', 'Fake account'];
export const RESTORE_REASONS = ['Removed by mistake', 'The seller fixed the problem'];
export const RESET_REASONS = ['Appeal accepted', 'Given by mistake', 'Good behaviour since'];
export const MESSAGE_TEMPLATES = [
  'Please check that your listings follow the GoodsMandi rules, and update or remove any that do not.',
  'A buyer said you did not turn up. Please tell people early if you need to change or cancel a deal.',
  'Please keep chats polite and about the item. Another complaint may lead to a warning.',
];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function span(ms: number) {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < 2 * DAY) { const h = Math.round(ms / HOUR); return `${h} ${h === 1 ? 'hour' : 'hours'}`; }
  return `${Math.round(ms / DAY)} days`;
}

/** "36 hours left" or "2 days late", and whether to show it in red or amber */
export function deadline(due: string, now: number): { text: string; tone: 'late' | 'soon' | 'fine' } {
  const left = new Date(due).getTime() - now;
  if (left <= 0) return { text: `${span(-left)} late`, tone: 'late' };
  return { text: `${span(left)} left`, tone: left < DAY ? 'soon' : 'fine' };
}

// What the admin log calls each action, in plain words
export const ACTION_LABELS: Record<string, string> = {
  ban: 'Banned a user',
  unban: 'Lifted a ban',
  reset_warnings: 'Reset warnings',
  remove_listing: 'Removed a listing',
  restore_listing: 'Restored a listing',
  clear_flag: 'Cleared a flag',
  send_message: 'Sent a message',
  note: 'Added a note',
  report_confirmed: 'Confirmed a report',
  report_dismissed: 'Dismissed a report',
  report_reopened: 'Reopened a report',
  grant_admin: 'Made someone an admin',
  revoke_admin: 'Removed admin rights',
  privacy_request_in_progress: 'Started a privacy request',
  privacy_request_resolved: 'Resolved a privacy request',
  privacy_request_rejected: 'Declined a privacy request',
  privacy_request_open: 'Reopened a privacy request',
  incident_logged: 'Logged a data incident',
  incident_updated: 'Updated a data incident',
};

export const actionLabel = (action: string) => ACTION_LABELS[action] ?? action.replaceAll('_', ' ');

export const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// "5 min ago", "3 hours ago", "2 days ago", then the date
export function timeAgo(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  const d = Math.round(h / 24);
  if (d < 7) return d === 1 ? 'yesterday' : `${d} days ago`;
  return formatDate(iso);
}

export const PAGE_SIZE = 25;

// The function this screen needs isn't in the database yet (the site went live before the
// database update ran). Say so plainly instead of showing a technical error.
export function adminError(err: unknown, fallback: string): string {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'PGRST202' || code === '42883') return 'This needs the latest database update, which has not run yet.';
  return errorMessage(err, fallback);
}
