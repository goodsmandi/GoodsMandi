import Image from 'next/image';
import Link from 'next/link';
import type { PublicListing } from '@/lib/publicListings';
import { bidSummaryText } from '@/lib/bids';
import { formatPrice } from '@/lib/utils';

// The card for people who aren't logged in: no seller, description or age
export default function PublicListingCard({ listing }: { listing: PublicListing }) {
  const photo = listing.photos?.[0];
  return (
    <Link
      href={`/listings/${listing.id}`}
      className="group block h-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-none transition-colors hover:border-slate-300 dark:hover:border-slate-600"
    >
      <div className="relative aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800">
        {photo && (
          <Image src={photo} alt={listing.title} fill className="object-cover" sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw" />
        )}
      </div>
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="font-medium text-slate-900 dark:text-white line-clamp-2 break-words min-w-0">{listing.title}</h3>
          <span className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">{formatPrice(listing.asking_price)}</span>
        </div>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{listing.category}</p>
        <p className={`mt-2 text-sm ${listing.bid_count ? 'font-medium text-brand-700 dark:text-brand-400' : 'text-slate-600 dark:text-slate-400'}`}>
          {bidSummaryText(listing.bid_count, listing.highest_bid)}
        </p>
      </div>
    </Link>
  );
}
