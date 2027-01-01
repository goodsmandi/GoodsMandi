'use client';

// The bids on an item, as every logged-in student sees them. The seller has BidDashboard instead.

import { useState } from 'react';
import Link from 'next/link';
import Avatar from '@/components/chat/Avatar';
import { useBids } from '@/components/listings/useBids';
import { formatPrice, timeAgo } from '@/lib/utils';

const SHOW_FIRST = 5;

export default function PublicBids({ listingId, currentUserId, isSold }: { listingId: string; currentUserId: string; isSold: boolean }) {
  const { bids, failed, reload } = useBids(listingId);
  const [showAll, setShowAll] = useState(false);

  const shown = showAll ? bids : bids?.slice(0, SHOW_FIRST);

  return (
    <section className="glass-card overflow-hidden" aria-labelledby="bids-title">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
        <h2 id="bids-title" className="font-semibold text-slate-900 dark:text-white">
          Bids{bids && bids.length > 0 ? ` (${bids.length})` : ''}
        </h2>
        {bids && bids.length > 1 && (
          <span className="text-right text-sm text-slate-600 dark:text-slate-400">
            Highest <span className="font-semibold text-slate-900 dark:text-white">{formatPrice(Number(bids[0].amount))}</span>
            {' '}&middot; Lowest <span className="font-semibold text-slate-900 dark:text-white">{formatPrice(Number(bids[bids.length - 1].amount))}</span>
          </span>
        )}
      </div>

      {!bids && failed ? (
        <div className="p-5 text-center text-sm">
          <p className="mb-3 text-slate-600 dark:text-slate-400">Couldn&apos;t load the bids.</p>
          <button type="button" onClick={() => void reload()} className="btn-secondary px-4 py-1.5 text-sm">Try again</button>
        </div>
      ) : !bids ? (
        <div className="space-y-3 p-5" aria-busy="true">
          <div className="skeleton h-10 w-full" />
          <div className="skeleton h-10 w-full" />
        </div>
      ) : bids.length === 0 ? (
        <p className="p-5 text-sm text-slate-600 dark:text-slate-400">{isSold ? 'No bids to show.' : 'No bids yet. Be the first.'}</p>
      ) : (
        <>
          <ol className="divide-y divide-slate-200 dark:divide-slate-800" aria-live="polite">
            {shown?.map((bid, i) => {
              const name = bid.bidder_name ?? 'Student';
              const mine = bid.bidder_id === currentUserId;
              return (
                <li key={bid.id} className={`flex items-center gap-3 px-5 py-3 ${mine ? 'bg-brand-50 dark:bg-brand-500/10' : ''}`}>
                  <Link href={`/profile/${bid.bidder_id}`} className="group flex min-w-0 flex-1 items-center gap-3">
                    <Avatar name={name} photo={bid.bidder_photo} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:underline">
                        {name}{mine && ' (you)'}
                      </span>
                      <span className="block text-xs text-slate-600 dark:text-slate-400">
                        {timeAgo(bid.placed_at)}{bid.changes > 0 && ', changed'}
                      </span>
                    </span>
                  </Link>
                  <span className="shrink-0 text-right">
                    <span className="block font-semibold text-slate-900 dark:text-white">{formatPrice(Number(bid.amount))}</span>
                    {bid.accepted ? <span className="badge-success">Accepted</span>
                      : i === 0 && !isSold && bids.length > 1 && <span className="badge-success">Highest</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          {bids.length > SHOW_FIRST && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="w-full border-t border-slate-200 dark:border-slate-800 px-5 py-3 text-sm font-medium text-brand-700 dark:text-brand-400 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              {showAll ? 'Show fewer' : `Show all ${bids.length} bids`}
            </button>
          )}
        </>
      )}
      {!isSold && (
        <p className="border-t border-slate-200 dark:border-slate-800 px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
          All logged-in students can see these. The seller can accept any bid, not only the highest.
        </p>
      )}
    </section>
  );
}
