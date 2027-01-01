import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import ListingForm from '@/components/listings/ListingForm';

export const metadata: Metadata = { title: 'Sell an item | GoodsMandi' };

export default async function CreateListingPage() {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  const user = userData?.user;
  if (!user) redirect('/login?next=/listings/create');

  const { data: profile } = await supabase.from('profiles').select('name').eq('id', user.id).maybeSingle();

  return <ListingForm userId={user.id} sellerName={profile?.name || 'You'} />;
}
