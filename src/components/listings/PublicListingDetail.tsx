import Image from 'next/image';
import Link from 'next/link';
import type { PublicListing } from '@/lib/publicListings';
import { bidSummaryText } from '@/lib/bids';
import { formatPrice } from '@/lib/utils';

// One item, for people who aren't logged in
export default function PublicListingDetail({ listing }: { listing: PublicListing }) {
  const photos = listing.photos ?? [];
  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/listings" className="mb-5 inline-block text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
        &larr; All items
      </Link>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="grid grid-cols-2 gap-3">
          {photos.map((photo, i) => (
            <div key={photo} className={`relative aspect-[4/3] overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 ${i === 0 ? 'col-span-2' : ''}`}>
              <Image src={photo} alt={i === 0 ? listing.title : `${listing.title}, photo ${i + 1}`} fill className="object-contain" sizes="(max-width: 1024px) 100vw, 60vw" />
            </div>
          ))}
        </div>
        <div className="glass-card h-fit p-6">
          <p className="text-sm text-slate-600 dark:text-slate-400">{listing.category}</p>
          <h1 className="mt-1 break-words text-2xl font-semibold text-slate-900 dark:text-white">{listing.title}</h1>
          <p className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">{formatPrice(listing.asking_price)}</p>
          <p className="mt-2 font-medium text-slate-700 dark:text-slate-300">{bidSummaryText(listing.bid_count, listing.highest_bid)}</p>
          <p className="mt-5 text-sm text-slate-600 dark:text-slate-400">
            Log in with your college account to see all the bids, the description and the seller, place a bid or start a chat.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <Link href={`/login?next=/listings/${listing.id}`} className="btn-primary text-center">Log in to bid</Link>
            <Link href="/signup" className="btn-secondary text-center">Sign up free</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
