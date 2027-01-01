'use client';

import { useEffect, useMemo } from 'react';
import { CATEGORY_COLORS, CATEGORY_TAG } from '@/lib/constants';
import { formatPrice } from '@/lib/utils';
import type { PhotoItem } from './PhotoUpload';

export type PreviewData = {
  photos: PhotoItem[];
  title: string;
  price: number | null;
  category: string;
  productAge: string;
  condition: string;
  description: string;
  meetupSpot: string;
  meetupTime: string;
  sellerName: string;
};

// What buyers see: the card in the listings grid, then the extra details on the item page.
// Kept close to ListingCard and ListingDetailClient by hand, so update it if those change.
export default function ListingPreview({ data }: { data: PreviewData }) {
  const cover = data.photos[0];
  const coverUrl = useMemo(() => (cover?.file ? URL.createObjectURL(cover.file) : cover?.url ?? null), [cover]);
  useEffect(() => () => {
    if (cover?.file && coverUrl) URL.revokeObjectURL(coverUrl);
  }, [cover, coverUrl]);

  const categoryColor = CATEGORY_COLORS[data.category as keyof typeof CATEGORY_COLORS] || CATEGORY_TAG;
  const meetup = [data.meetupSpot.trim(), data.meetupTime.trim()].filter(Boolean).join(', ');

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">In the listings</p>
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="relative aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800">
            {coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- local blob preview
              <img src={coverUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">Your cover photo</div>
            )}
            {data.category && (
              <span className={`absolute left-2 top-2 rounded border border-slate-300 px-2 py-0.5 text-xs font-medium dark:border-slate-700 ${categoryColor}`}>
                {data.category}
              </span>
            )}
          </div>
          <div className="p-4">
            <div className="mb-2 flex items-start justify-between gap-3">
              <h3 className={`line-clamp-2 text-base font-medium ${data.title.trim() ? 'text-slate-900 dark:text-white' : 'text-slate-400'}`}>
                {data.title.trim() || 'Your title'}
              </h3>
              <span className="whitespace-nowrap text-base font-semibold text-slate-900 dark:text-white">
                {data.price ? formatPrice(data.price) : '₹ --'}
              </span>
            </div>
            {data.description.trim() && (
              <p className="mb-2 line-clamp-2 break-words text-sm text-slate-600 dark:text-slate-400">{data.description.trim()}</p>
            )}
            <p className="mb-2 text-sm text-slate-600 dark:text-slate-400">No bids yet</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {[data.condition, data.productAge].filter(Boolean).join(' · ') || 'Condition and age'} · just now
            </p>
            <p className="mt-3 border-t border-slate-200 pt-3 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300">
              {data.sellerName}
            </p>
          </div>
        </div>
      </div>

      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">On the item page (logged-in students)</p>
        <dl className="space-y-2 rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-800">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Condition</dt>
            <dd className="text-right text-slate-900 dark:text-white">{data.condition || '--'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Meet-up</dt>
            <dd className="text-right text-slate-900 dark:text-white">{meetup || 'Agree in chat'}</dd>
          </div>
          {data.description.trim() && (
            <div className="border-t border-slate-200 pt-2 dark:border-slate-800">
              <dt className="sr-only">Description</dt>
              <dd className="whitespace-pre-line break-words text-slate-700 dark:text-slate-300">{data.description.trim()}</dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  );
}
