'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { formatPrice } from '@/lib/utils';
import { median, titleKeywords } from '@/lib/listingForm';

type Similar = { id: string; title: string; asking_price: number };
type Result = { key: string; items: Similar[]; matchedTitle: boolean };

interface PriceHelpProps {
  title: string;
  /** The category as searched: a standard one, or "Others" */
  category: string;
  excludeId?: string;
  onUsePrice: (price: number) => void;
}

const MAX_SHOWN = 3;

// What similar items on the site are listed for right now. Only active listings can be
// seen, so this shows asking prices, not what things sold for.
export default function PriceHelp({ title, category, excludeId, onUsePrice }: PriceHelpProps) {
  const [latest, setLatest] = useState<Result | null>(null);
  const keywords = titleKeywords(title).join(' ');
  const key = `${category}|${keywords}`;
  // Only show an answer for what is on the form now
  const result = latest?.key === key ? latest : null;

  useEffect(() => {
    if (!category) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const supabase = createClient();
      const search = async (query: string) => {
        const { data } = await supabase.rpc('search_listings', {
          p_query: query,
          p_category: category,
          p_sort: 'newest',
          p_limit: 40,
          p_offset: 0,
        });
        return ((data ?? []) as Similar[])
          .filter((row) => row.id !== excludeId)
          .map((row) => ({ ...row, asking_price: Number(row.asking_price) }));
      };
      // Try the item's own words first, then fall back to everything in the category
      let items: Similar[] = [];
      let matchedTitle = false;
      if (keywords) {
        items = await search(keywords);
        if (items.length === 0 && keywords.includes(' ')) items = await search(keywords.split(' ')[0]);
        matchedTitle = items.length > 0;
      }
      if (items.length === 0) items = await search('');
      if (!cancelled) setLatest({ key: `${category}|${keywords}`, items, matchedTitle });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [keywords, category, excludeId]);

  if (!category) {
    return <p className="text-xs text-slate-500">Pick a category to see what similar items are listed for.</p>;
  }
  if (!result) return <p className="text-xs text-slate-500">Looking for similar items...</p>;
  if (result.items.length === 0) {
    return (
      <p className="text-xs text-slate-500">
        No similar items listed right now, so you set the market. Check what it costs new and go lower.
      </p>
    );
  }

  const prices = result.items.map((item) => item.asking_price);
  const typical = median(prices)!;
  const low = Math.min(...prices);
  const high = Math.max(...prices);

  return (
    <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-xs text-slate-600 dark:text-slate-400 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          {result.matchedTitle ? 'Similar items' : 'Items in this category'} are listed at about{' '}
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
      {result.matchedTitle && (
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
      )}
      <p className="text-slate-500">These are asking prices. Items priced a little under similar ones usually get bids sooner.</p>
    </div>
  );
}
