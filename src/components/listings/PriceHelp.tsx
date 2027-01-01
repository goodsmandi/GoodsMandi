'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { formatPrice } from '@/lib/utils';
import { median, titleKeywords } from '@/lib/listingForm';

type Similar = { id: string; title: string; asking_price: number; seller_id: string };
type Result = { key: string; items: Similar[]; matchedTitle: boolean; failed?: boolean };

interface PriceHelpProps {
  title: string;
  /** The category as searched: a standard one, or "Others" */
  category: string;
  /** Your own listings aren't a guide to the price */
  userId: string;
  onUsePrice: (price: number) => void;
}

const MAX_SHOWN = 3;

// What similar items on the site are listed for right now. Only active listings can be
// seen, so this shows asking prices, not what things sold for.
export default function PriceHelp({ title, category, userId, onUsePrice }: PriceHelpProps) {
  const [latest, setLatest] = useState<Result | null>(null);
  const keywords = titleKeywords(title, 3).join(' ');
  const key = `${category}|${keywords}`;
  // Only show an answer for what is on the form now
  const result = latest?.key === key ? latest : null;

  useEffect(() => {
    if (!category) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const supabase = createClient();
      const search = async (query: string) => {
        const { data, error } = await supabase.rpc('search_listings', {
          p_query: query,
          p_category: category,
          p_sort: 'newest',
          p_limit: 40,
          p_offset: 0,
        });
        if (error) throw error;
        return ((data ?? []) as Similar[])
          .filter((row) => row.seller_id !== userId)
          .map((row) => ({ ...row, asking_price: Number(row.asking_price) }));
      };
      const answerKey = `${category}|${keywords}`;
      try {
        // Try the item's own words, most telling first, then everything in the category.
        // Search also looks in descriptions; only a match in the title counts as similar.
        let items: Similar[] = [];
        for (const word of keywords ? keywords.split(' ') : []) {
          items = (await search(word)).filter((row) => row.title.toLowerCase().includes(word));
          if (items.length > 0 || cancelled) break;
        }
        const matchedTitle = items.length > 0;
        if (!matchedTitle && !cancelled) items = await search('');
        if (!cancelled) setLatest({ key: answerKey, items, matchedTitle });
      } catch {
        if (!cancelled) setLatest({ key: answerKey, items: [], matchedTitle: false, failed: true });
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [keywords, category, userId]);

  if (!category) {
    return <p className="text-xs text-slate-500">Pick a category to see what similar items are listed for.</p>;
  }
  if (!result) return <p className="text-xs text-slate-500">Looking for similar items...</p>;
  if (result.failed) return <p className="text-xs text-slate-500">Couldn&apos;t look up similar items. You can still set your own price.</p>;
  if (result.items.length === 0) {
    return (
      <p className="text-xs text-slate-500">
        No one else has listed something like this right now. Check what it costs new, then go lower for a used one.
      </p>
    );
  }

  const prices = result.items.map((item) => item.asking_price);
  const typical = median(prices)!;
  const low = Math.min(...prices);
  const high = Math.max(...prices);

  // A whole category mixes laptops with chargers, so there is no "usual" price to suggest
  if (!result.matchedTitle) {
    return (
      <p className="text-xs text-slate-500">
        Nothing similar is listed yet. Other items in this category are priced{' '}
        {low === high ? <>at {formatPrice(low)}</> : <>from {formatPrice(low)} to {formatPrice(high)}</>}.
      </p>
    );
  }

  return (
    <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-xs text-slate-600 dark:text-slate-400 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          Similar items are listed at about{' '}
          <strong className="text-slate-900 dark:text-white">{formatPrice(typical)}</strong>
          {prices.length > 1 && low !== high && <> ({formatPrice(low)} to {formatPrice(high)}, {prices.length} listed)</>}
          {prices.length === 1 && ' (1 listed)'}.
        </p>
        <button
          type="button"
          onClick={() => onUsePrice(typical)}
          className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 font-medium text-slate-800 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500"
        >
          Use {formatPrice(typical)}
        </button>
      </div>
      <ul className="space-y-1">
          {result.items.slice(0, MAX_SHOWN).map((item) => (
            <li key={item.id} className="flex justify-between gap-3">
              <a href={`/listings/${item.id}`} target="_blank" rel="noopener" className="truncate hover:underline">
                {item.title}
              </a>
              <span className="shrink-0 text-slate-800 dark:text-slate-200">{formatPrice(item.asking_price)}</span>
            </li>
          ))}
      </ul>
      <p className="text-slate-500">These are asking prices on GoodsMandi now, not what items sold for.</p>
    </div>
  );
}
