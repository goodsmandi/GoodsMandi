// Public bids: everyone logged in sees every bid on an item, with names. The limits here
// are enforced in the database too (20270102150000_public_bids.sql), so change both.
import { MIN_BID_PERCENTAGE } from '@/lib/constants';
import { formatPrice } from '@/lib/utils';

export const MAX_BID_CHANGES = 5;
export const MAX_BID_MULTIPLE = 3;

/** Changes left after this many bids (the first one is not a change). Withdrawing doesn't reset it. */
export const changesLeftAfter = (attempts: number) => MAX_BID_CHANGES - Math.max(attempts - 1, 0);

export function withdrawQuestion(attempts: number): string {
  const left = changesLeftAfter(attempts);
  return left > 0
    ? `Withdraw your bid? If you bid on this item again, it counts as one of your ${left} remaining change${left === 1 ? '' : 's'}.`
    : "Withdraw your bid? You've used all your changes, so you can't bid on this item again.";
}

/** A row of listing_bids(), highest first; of two equal bids, the earlier one comes first */
export type PublicBid = {
  id: string;
  bidder_id: string;
  bidder_name: string | null;
  bidder_photo: string | null;
  bidder_rating: number | string | null;
  amount: number;
  changes: number;
  placed_at: string;
  accepted: boolean;
};

// Sent on the window when bids may have changed, so every part of the page loads them again
export const BIDS_CHANGED_EVENT = 'goodsmandi:bids-changed';

// Round up: the database rejects anything below exactly 70%, so 699.3 must become 700, not 699
export const lowestBid = (askingPrice: number) => Math.ceil(askingPrice * MIN_BID_PERCENTAGE);
export const highestAllowedBid = (askingPrice: number) => Math.floor(askingPrice * MAX_BID_MULTIPLE);

function step(amount: number): number {
  if (amount < 200) return 5;
  if (amount < 1000) return 20;
  if (amount < 5000) return 50;
  if (amount < 20000) return 200;
  return 500;
}

/** Amounts to tap: a little above the highest other bid, or a spread up to the price if there is none */
export function suggestedBids(askingPrice: number, highestOther: number | null, mine: number | null): number[] {
  const low = lowestBid(askingPrice);
  const high = highestAllowedBid(askingPrice);
  let amounts: number[];
  if (highestOther === null) {
    const size = step(askingPrice);
    amounts = [low, Math.ceil((askingPrice * 0.85) / size) * size, Math.round(askingPrice)];
  } else {
    const size = step(highestOther);
    const next = (Math.floor(highestOther / size) + 1) * size;
    amounts = [next, next + size, next + size * 4];
  }
  return [...new Set(amounts)].filter((a) => a >= low && a <= high && a !== mine);
}

export const bidCountText = (count: number) => `${count} ${count === 1 ? 'bid' : 'bids'}`;

/** "Highest bid ₹900 · 3 bids", for cards */
export function bidSummaryText(count: number | null | undefined, highest: number | null | undefined): string {
  if (!count || highest == null) return 'No bids yet';
  return `Highest bid ${formatPrice(Number(highest))} · ${bidCountText(Number(count))}`;
}
