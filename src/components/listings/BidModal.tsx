'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { useBids } from '@/components/listings/useBids';
import { BIDS_CHANGED_EVENT, MAX_BID_CHANGES, bidCountText, highestAllowedBid, lowestBid, suggestedBids } from '@/lib/bids';
import { errorMessage, formatPrice } from '@/lib/utils';

interface BidModalProps {
  listing: {
    id: string;
    title: string;
    asking_price: number;
  };
  isOpen: boolean;
  onClose: () => void;
}

type ExistingBid = { id: string; bid_amount: number; bid_attempts: number; status: string };

export default function BidModal({ listing, isOpen, onClose }: BidModalProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [bidAmount, setBidAmount] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingBid, setExistingBid] = useState<ExistingBid | null>(null);
  const [checkingBid, setCheckingBid] = useState(true);
  // Bids used on this item before withdrawing. Bidding again carries on from there.
  const [withdrawnAttempts, setWithdrawnAttempts] = useState(0);

  const askingPrice = Number(listing.asking_price);
  const minBid = lowestBid(askingPrice);
  const maxBid = highestAllowedBid(askingPrice);

  // What everyone else is bidding, kept up to date while this is open
  const { bids } = useBids(listing.id, isOpen);
  const others = bids?.filter((b) => b.id !== existingBid?.id) ?? [];
  const highestOther = others.length > 0 ? Number(others[0].amount) : null;
  const leading = !!existingBid && bids?.[0]?.id === existingBid.id;
  const quickAmounts = bids ? suggestedBids(askingPrice, highestOther, existingBid ? Number(existingBid.bid_amount) : null) : [];

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    (async () => {
      setCheckingBid(true);
      setError(null);
      try {
        const supabase = createClient();
        const { data: userData } = await supabase.auth.getUser();
        if (!userData.user) return;

        const { data: bid } = await supabase
          .from('bids')
          .select('id, bid_amount, bid_attempts, status')
          .eq('listing_id', listing.id)
          .eq('bidder_id', userData.user.id)
          .maybeSingle();

        let used = 0;
        if (!bid) {
          const { data } = await supabase.rpc('my_withdrawn_bid_attempts', { p_listing: listing.id });
          used = Number(data ?? 0);
        }

        if (cancelled) return;
        setExistingBid(bid);
        setWithdrawnAttempts(used);
        setBidAmount(bid ? String(Math.round(Number(bid.bid_amount))) : '');
      } catch {
        // Not critical: worst case they see the "new bid" form
      } finally {
        if (!cancelled) setCheckingBid(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, listing.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, loading, onClose]);

  // The first bid counts as attempt 1. A new bid after a withdrawal counts as a change,
  // so it can still be placed with no changes left after it, but not past that.
  const changesLeft = existingBid
    ? MAX_BID_CHANGES - (existingBid.bid_attempts - 1)
    : MAX_BID_CHANGES - withdrawnAttempts;
  const isMaxedOut = existingBid ? changesLeft <= 0 : changesLeft < 0;
  const isLocked = !!existingBid && existingBid.status !== 'pending';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amount = Number(bidAmount);

    if (!Number.isInteger(amount) || amount < minBid) {
      setError(`The lowest bid you can place is ${formatPrice(minBid)} (70% of the price).`);
      return;
    }
    if (amount > maxBid) {
      setError(`The highest bid you can place is ${formatPrice(maxBid)} (3 times the price).`);
      return;
    }
    if (existingBid && amount === Number(existingBid.bid_amount)) {
      setError('That is the same as your current bid.');
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw new Error('Log in to place a bid.');

      const { data: profile } = await supabase.from('profiles').select('banned').eq('id', userData.user.id).single();
      if (profile?.banned) throw new Error('Your account is restricted from bidding.');

      if (existingBid) {
        // The database counts the attempt; we only send the new amount
        const { error: bidError } = await supabase.from('bids').update({ bid_amount: amount }).eq('id', existingBid.id);
        if (bidError) throw bidError;
      } else {
        const { error: bidError } = await supabase.from('bids').insert({
          listing_id: listing.id,
          bidder_id: userData.user.id,
          bid_amount: amount,
        });
        if (bidError) {
          if (bidError.code === '23505') throw new Error('You already have a bid here. Close this and open it again to change it.');
          throw bidError;
        }
      }

      showToast(existingBid ? 'Bid changed' : 'Bid placed', 'success');
      window.dispatchEvent(new Event(BIDS_CHANGED_EVENT));
      onClose();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err, "Couldn't place your bid. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  // Only a waiting offer can be taken back
  const canWithdraw = !!existingBid && existingBid.status === 'pending';

  const handleWithdraw = async () => {
    if (!confirm('Withdraw your bid? It disappears from the list. If you bid here again, that counts as one of your changes.')) return;
    setError(null);
    setLoading(true);
    try {
      const { error: withdrawError } = await createClient().rpc('withdraw_offer', { p_listing: listing.id });
      if (withdrawError) throw withdrawError;
      showToast('Bid withdrawn', 'success');
      window.dispatchEvent(new Event(BIDS_CHANGED_EVENT));
      onClose();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err, "Couldn't withdraw your bid. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  const withdrawButton = canWithdraw && (
    <button
      type="button"
      onClick={handleWithdraw}
      disabled={loading}
      className="w-full text-center text-sm text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
    >
      Withdraw my bid
    </button>
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="bid-title">
      <div className="absolute inset-0 bg-slate-900/50 dark:bg-black/70" onClick={() => !loading && onClose()} aria-hidden="true" />
      <div className="relative w-full max-w-md rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-2xl">
        <h2 id="bid-title" className="text-lg font-semibold text-slate-900 dark:text-white mb-1">
          {existingBid ? 'Change your bid' : 'Place a bid'}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-5 truncate">{listing.title}</p>

        {checkingBid ? (
          <div className="space-y-3" aria-busy="true">
            <div className="skeleton h-11 w-full" />
            <div className="skeleton h-4 w-2/3" />
          </div>
        ) : isLocked || isMaxedOut ? (
          <div className="space-y-4">
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
              {isLocked
                ? `The seller has already responded to your bid of ${formatPrice(Number(existingBid?.bid_amount))}.`
                : existingBid
                  ? `You've changed your bid ${MAX_BID_CHANGES} times, which is the limit. Your bid of ${formatPrice(Number(existingBid.bid_amount))} stands.`
                  : `You've already changed your bid ${MAX_BID_CHANGES} times on this item and then withdrew it, so you can't bid on it again.`}
            </div>
            {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
            <button type="button" onClick={onClose} className="btn-secondary w-full" disabled={loading}>
              Close
            </button>
            {withdrawButton}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {bids && (
              <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-4 py-3 text-sm" aria-live="polite">
                {bids.length === 0 ? (
                  <p className="text-slate-700 dark:text-slate-300">No bids yet. Yours will be the first.</p>
                ) : (
                  <>
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-600 dark:text-slate-400">Highest bid</span>
                      <span className="font-semibold text-slate-900 dark:text-white">{formatPrice(Number(bids[0].amount))}</span>
                    </div>
                    <div className="mt-1 flex justify-between gap-3">
                      <span className="text-slate-600 dark:text-slate-400">Lowest bid</span>
                      <span className="text-slate-800 dark:text-slate-200">{formatPrice(Number(bids[bids.length - 1].amount))}</span>
                    </div>
                    <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                      {leading ? 'You have the highest bid.' : `${bidCountText(bids.length)} so far. Yours doesn't have to be the highest.`}
                    </p>
                  </>
                )}
              </div>
            )}
            <div>
              <label htmlFor="bid-amount" className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                {existingBid ? 'New amount' : 'Your bid'}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-400">₹</span>
                <input
                  id="bid-amount"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus
                  value={bidAmount}
                  onChange={(e) => setBidAmount(e.target.value.replace(/\D/g, '').slice(0, 7))}
                  className="input-field pl-7 text-lg font-medium"
                  placeholder={String(minBid)}
                  disabled={loading}
                />
              </div>
              {quickAmounts.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {quickAmounts.map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      onClick={() => setBidAmount(String(amount))}
                      disabled={loading}
                      aria-pressed={bidAmount === String(amount)}
                      className={`rounded-full border px-3 py-1 text-sm font-medium transition-colors ${
                        bidAmount === String(amount)
                          ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-500/15 dark:text-brand-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-brand-500'
                      }`}
                    >
                      {formatPrice(amount)}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-2 flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400">Price {formatPrice(askingPrice)}</span>
                <span className="text-brand-600 dark:text-brand-400">Lowest allowed {formatPrice(minBid)}</span>
              </div>
            </div>

            <p className="text-xs text-slate-500">
              {existingBid
                ? `You can change your bid ${changesLeft} more time${changesLeft === 1 ? '' : 's'}.`
                : withdrawnAttempts > 0
                  ? `You withdrew a bid here before, so this counts as a change. You can change it ${changesLeft} more time${changesLeft === 1 ? '' : 's'} after this. Other students see your name and your bid.`
                  : `You can change your bid up to ${MAX_BID_CHANGES} times. Other students see your name and your bid.`}
            </p>

            {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}

            <div className="flex gap-3">
              <button type="button" onClick={onClose} className="btn-secondary flex-1" disabled={loading}>
                Cancel
              </button>
              <button type="submit" className="btn-primary flex-1" disabled={loading || !bidAmount}>
                {loading ? 'Saving...' : existingBid ? 'Change bid' : 'Place bid'}
              </button>
            </div>
            {withdrawButton}
          </form>
        )}
      </div>
    </div>
  );
}
