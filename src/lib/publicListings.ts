// What people who aren't logged in can see of a listing: see
// public_listings() in supabase/migrations/20270102150000_public_bids.sql. Never add seller details here.
import { createClient } from '@/lib/supabase/server';

export type PublicListing = {
  id: string;
  title: string;
  asking_price: number;
  category: string;
  photos: string[] | null;
  bid_count: number;
  /** Null when there are no bids. Who placed them is never sent. */
  highest_bid: number | null;
  total_count: number;
};

export async function getPublicListings(options: {
  query?: string;
  category?: string | null;
  limit?: number;
  offset?: number;
  id?: string;
}): Promise<{ listings: PublicListing[]; total: number; failed: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('public_listings', {
    p_query: options.query?.trim() ?? '',
    p_category: options.category ?? null,
    p_limit: options.limit ?? 24,
    p_offset: options.offset ?? 0,
    p_id: options.id ?? null,
  });
  if (error) console.error('Error fetching public listings:', error.message, error.code);
  const listings = (data as PublicListing[] | null) ?? [];
  return { listings, total: Number(listings[0]?.total_count ?? 0), failed: !!error };
}
