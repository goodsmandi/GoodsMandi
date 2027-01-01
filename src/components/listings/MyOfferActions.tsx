'use client';

// What a buyer can do about their own offer, in plain sight (the listing page and the chat):
//  - an offer the seller hasn't answered yet: "Withdraw bid"
//  - an offer the seller accepted (and the sale isn't rated): "Cancel purchase"
//  - in the chat (canOffer): "Place a bid" or "Change" too
// Otherwise nothing shows for people with no offer on this listing. The seller never sees it.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import BidModal from '@/components/listings/BidModal';
import { BIDS_CHANGED_EVENT, withdrawQuestion } from '@/lib/bids';
import { Spinner } from '@/components/ui/Spinner';
import { errorMessage, formatPrice } from '@/lib/utils';

type State = {
  /** Null: no offer yet */
  bidAmount: number | null;
  bidStatus: string | null;
  bidAttempts: number;
  title: string;
  askingPrice: number;
  listingStatus: string;
  iAmSelectedBuyer: boolean;
  iRated: boolean;
};

type Props = {
  listingId: string;
  /** Tighter layout for the strip at the top of a chat */
  compact?: boolean;
  /** Also offer to make or change an offer here */
  canOffer?: boolean;
  onChange?: () => void;
};

export default function MyOfferActions({ listingId, compact = false, canOffer = false, onChange }: Props) {
  const router = useRouter();
  const { showToast } = useToast();
  const [state, setState] = useState<State | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offering, setOffering] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    const me = userData.user?.id;
    if (!me) {
      setState(null);
      return;
    }
    const [{ data: bid }, { data: listing }, { count: ratedCount }] = await Promise.all([
      supabase.from('bids').select('bid_amount, bid_attempts, status').eq('listing_id', listingId).eq('bidder_id', me).maybeSingle(),
      supabase.from('listings').select('title, asking_price, status, selected_bidder_id, seller_id').eq('id', listingId).maybeSingle(),
      supabase.from('ratings').select('id', { head: true, count: 'exact' }).eq('listing_id', listingId).eq('rater_id', me),
    ]);
    if (!listing || listing.seller_id === me) {
      setState(null);
      return;
    }
    setState({
      bidAmount: bid ? Number(bid.bid_amount) : null,
      bidStatus: bid ? String(bid.status) : null,
      bidAttempts: bid ? Number(bid.bid_attempts) : 0,
      title: String(listing.title),
      askingPrice: Number(listing.asking_price),
      listingStatus: String(listing.status),
      iAmSelectedBuyer: listing.selected_bidder_id === me,
      iRated: (ratedCount ?? 0) > 0,
    });
  }, [listingId]);

  useEffect(() => {
    // Loads once the page is shown; the setState calls happen after the data arrives
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const reload = () => void load();
    window.addEventListener(BIDS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(BIDS_CHANGED_EVENT, reload);
  }, [load]);

  if (!state) return null;

  const canWithdraw = state.listingStatus === 'active' && state.bidStatus === 'pending';
  const canCancel = state.listingStatus === 'sold' && state.iAmSelectedBuyer && !state.iRated;
  const canStart = canOffer && state.listingStatus === 'active' && state.bidAmount === null;
  if (!canWithdraw && !canCancel && !canStart) return null;

  const run = async (fn: 'withdraw_offer' | 'cancel_purchase', done: string) => {
    setBusy(true);
    try {
      const { error } = await createClient().rpc(fn, { p_listing: listingId });
      if (error) throw error;
      showToast(done, 'success');
      setConfirming(false);
      window.dispatchEvent(new Event(BIDS_CHANGED_EVENT)); // loads this again too
      onChange?.();
      router.refresh();
    } catch (err) {
      showToast(errorMessage(err, 'That did not work. Please try again.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const withdraw = () => {
    if (confirm(withdrawQuestion(state.bidAttempts))) void run('withdraw_offer', 'Bid withdrawn');
  };

  const box = compact
    ? 'border-b border-slate-200 dark:border-slate-800 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 sm:px-4'
    : 'rounded-md border border-amber-500/30 bg-amber-500/10 p-3';

  const offerModal = canOffer && (
    <BidModal
      isOpen={offering}
      onClose={() => {
        setOffering(false);
        void load();
        onChange?.();
      }}
      listing={{ id: listingId, title: state.title, asking_price: state.askingPrice }}
    />
  );

  if (canStart) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-3 py-2 text-sm sm:px-4">
        <span className="text-slate-700 dark:text-slate-300">You haven&apos;t placed a bid yet.</span>
        <button type="button" onClick={() => setOffering(true)} className="btn-primary px-3 py-1 text-sm">Place a bid</button>
        {offerModal}
      </div>
    );
  }

  return (
    <div className={box}>
      {!confirming ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-slate-800 dark:text-slate-200">
            {canWithdraw && compact
              ? <>Your bid: <span className="font-semibold">{formatPrice(state.bidAmount ?? 0)}</span></>
              : canWithdraw
              ? <>Your bid of <span className="font-semibold">{formatPrice(state.bidAmount ?? 0)}</span> is waiting for the seller.</>
              : <>The seller accepted your bid of <span className="font-semibold">{formatPrice(state.bidAmount ?? 0)}</span>.</>}
          </span>
          <span className="flex gap-2">
          {canOffer && canWithdraw && (
            <button type="button" onClick={() => setOffering(true)} disabled={busy} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 text-sm font-medium text-slate-800 dark:text-slate-100 hover:border-brand-500">
              Change
            </button>
          )}
          <button
            type="button"
            onClick={() => (canWithdraw ? withdraw() : setConfirming(true))}
            disabled={busy}
            className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 text-sm font-medium text-slate-800 dark:text-slate-100 hover:border-red-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-60"
          >
            {busy ? <Spinner size="sm" /> : canWithdraw ? (compact ? 'Withdraw' : 'Withdraw bid') : 'Cancel purchase'}
          </button>
          </span>
          {offerModal}
        </div>
      ) : (
        <div className="space-y-2 text-sm" role="alertdialog" aria-label="Cancel this purchase?">
          <p className="font-medium text-slate-900 dark:text-white">Cancel this purchase?</p>
          <ul className="list-disc space-y-0.5 pl-5 text-slate-700 dark:text-slate-300">
            <li>The seller is told, and the item goes to the next buyer or back up for sale.</li>
            <li>You can&apos;t bid on this item again.</li>
            <li>Cancelling 3 purchases within 30 days stops you bidding for a while.</li>
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => void run('cancel_purchase', 'Purchase cancelled')}
              disabled={busy}
              className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
            >
              {busy ? <Spinner size="sm" /> : 'Yes, cancel purchase'}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="btn-secondary text-sm">
              Keep it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
