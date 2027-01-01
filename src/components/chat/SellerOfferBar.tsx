'use client';

// What a seller can do about this buyer's offer without leaving the chat

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { errorMessage, formatPrice } from '@/lib/utils';
import ConfirmDialog from './ConfirmDialog';

type Bid = { id: string; bid_amount: number; status: 'pending' | 'selected' | 'backup' | 'rejected' };

type Props = {
  listingId: string;
  buyerId: string;
  buyerName: string;
  askingPrice: number;
  listingStatus: 'active' | 'sold' | 'removed';
  onChange: () => void;
};

export default function SellerOfferBar({ listingId, buyerId, buyerName, askingPrice, listingStatus, onChange }: Props) {
  const { showToast } = useToast();
  const [bid, setBid] = useState<Bid | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from('bids').select('id, bid_amount, status').eq('listing_id', listingId).eq('bidder_id', buyerId).maybeSingle();
    setBid((data as Bid | null) ?? null);
  }, [listingId, buyerId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the query resolves
    void load();
  }, [load]);

  if (!bid) return null;

  const amount = formatPrice(Number(bid.bid_amount));
  const canAccept = bid.status === 'pending' && listingStatus === 'active';

  const accept = async () => {
    setBusy(true);
    const { error } = await createClient().rpc('accept_offer', { p_bid: bid.id });
    setBusy(false);
    if (error) showToast(errorMessage(error, "Couldn't accept the offer. Please try again."), 'error');
    else showToast('Offer accepted. Agree on a time and place to meet.', 'success');
    await load();
    onChange();
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm sm:px-4">
      <span className="min-w-0 text-slate-800 dark:text-slate-200">
        {bid.status === 'selected' ? <>You accepted {buyerName}&apos;s offer of <b className="font-semibold">{amount}</b>.</>
          : bid.status === 'backup' ? <>{buyerName} is your backup buyer at <b className="font-semibold">{amount}</b>.</>
          : canAccept ? <>{buyerName} offers <b className="font-semibold">{amount}</b>{Number(bid.bid_amount) < askingPrice && ` (you asked ${formatPrice(askingPrice)})`}.</>
          : <>{buyerName} offered <b className="font-semibold">{amount}</b>. {listingStatus === 'sold' ? 'You sold it to someone else.' : ''}</>}
      </span>
      <span className="flex gap-2">
        <Link href={`/listings/${listingId}`} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 font-medium text-slate-800 dark:text-slate-100 hover:border-slate-400">
          {bid.status === 'selected' ? 'Manage sale' : 'All offers'}
        </Link>
        {canAccept && (
          <button type="button" onClick={() => setAsking(true)} disabled={busy} className="btn-primary px-3 py-1 text-sm">{busy ? 'Accepting...' : 'Accept'}</button>
        )}
      </span>
      {asking && (
        <ConfirmDialog title={`Accept ${amount}?`} confirmLabel="Accept offer" onConfirm={accept} onClose={() => setAsking(false)}>
          <p>The item is marked as sold to {buyerName}, and your other buyers are told it went to someone else.</p>
          <p>If it falls through, you can put it back up for sale from the item&apos;s page.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
