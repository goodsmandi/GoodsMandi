// What people who aren't logged in can see of a listing: see
// supabase/migrations/20261230120000_public_listings.sql. Never add seller details here.
import { createClient } from '@/lib/supabase/server';

export type PublicListing = {
  id: string;
  title: string;
  asking_price: number;
  category: string;
  photos: string[] | null;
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
