// Shared by the sell page and the edit page. The database checks the same limits
// (20270103120000_sell_page.sql and earlier migrations), so change both together.

export const TITLE_MIN = 3;
export const TITLE_MAX = 80;
export const DESCRIPTION_MAX = 300;
export const PRICE_MAX = 500000;
export const MEETUP_SPOT_MAX = 60;
export const MEETUP_TIME_MAX = 60;

export const ITEM_CONDITIONS = [
  { value: 'Like new', hint: 'Barely used, no marks' },
  { value: 'Good', hint: 'Used, small signs of wear' },
  { value: 'Fair', hint: 'Clear wear, works fine' },
  { value: 'Needs repair', hint: 'Something is broken or missing' },
] as const;

export type ItemCondition = (typeof ITEM_CONDITIONS)[number]['value'];

// Tap to fill; sellers can still type any place
export const MEETUP_SUGGESTIONS = ['Library', 'Main gate', 'Hostel gate', 'Food court', 'Academic block', 'Parking'] as const;
export const MEETUP_TIME_SUGGESTIONS = ['Weekdays after 4 pm', 'Evenings', 'Weekends', 'Any time, message me'] as const;

// Whole-word match, so "drum" doesn't trip "rum" and "begun" doesn't trip "gun"
export function findFlaggedWords(text: string, keywords: readonly string[]): string[] {
  const lower = text.toLowerCase();
  return keywords.filter((keyword) => {
    const escaped = keyword.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}s?\\b`).test(lower);
  });
}

/** Words worth searching on for similar items: the longest few, skipping filler */
const FILLER = new Set(['with', 'and', 'for', 'the', 'new', 'used', 'old', 'good', 'like', 'sale', 'only', 'very']);
export function titleKeywords(title: string, count = 2): string[] {
  const words = title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !FILLER.has(w));
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, count);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}
