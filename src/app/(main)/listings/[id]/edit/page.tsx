import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import ListingForm from '@/components/listings/ListingForm';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata: Metadata = { title: 'Edit listing | GoodsMandi', robots: { index: false, follow: false } };

export default async function EditListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  const user = userData?.user;
  if (!user) redirect(`/login?next=/listings/${id}/edit`);

  const { data: listing } = await supabase
    .from('listings')
    .select('id, seller_id, title, category, asking_price, product_age, item_condition, description, meetup_spot, availability_window, photos, status')
    .eq('id', id)
    .maybeSingle();

  // Only the seller edits, and only while the listing is up
  if (!listing || listing.seller_id !== user.id) notFound();
  if (listing.status !== 'active') {
    return (
      <div className="mx-auto max-w-lg glass-card p-6 text-center">
        <h1 className="mb-2 text-xl font-semibold text-slate-900 dark:text-white">This listing can&apos;t be edited</h1>
        <p className="mb-5 text-sm text-slate-600 dark:text-slate-400">
          It&apos;s {listing.status === 'sold' ? 'sold' : 'no longer up'}, so its details are final.
        </p>
        <Link href={`/listings/${id}`} className="btn-primary">Back to the listing</Link>
      </div>
    );
  }

  // The database locks the details once anyone has bid (protect_listing). The seller sees every bid.
  const [{ count: bidCount }, { data: profile }] = await Promise.all([
    supabase.from('bids').select('id', { count: 'exact', head: true }).eq('listing_id', id),
    supabase.from('profiles').select('name').eq('id', user.id).maybeSingle(),
  ]);

  return (
    <ListingForm
      userId={user.id}
      sellerName={profile?.name || 'You'}
      lockedByBids={(bidCount ?? 0) > 0}
      existing={{
        id: listing.id,
        title: listing.title,
        category: listing.category,
        askingPrice: Number(listing.asking_price),
        productAge: listing.product_age,
        condition: listing.item_condition,
        description: listing.description,
        meetupSpot: listing.meetup_spot,
        meetupTime: listing.availability_window,
        photos: listing.photos ?? [],
      }}
    />
  );
}
