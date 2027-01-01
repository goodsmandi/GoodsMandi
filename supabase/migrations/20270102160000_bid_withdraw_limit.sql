-- 20270102160000_bid_withdraw_limit.sql
-- Closes a gap in the 5-change limit from 20270102150000: withdrawing a bid deleted it,
-- and with it the count of changes, so withdrawing and bidding again gave 5 fresh changes.
-- Now the count is kept when a bid is withdrawn, and a new bid on the same item carries on
-- from it: bidding again counts as one change, and after the 5th change there is no new bid.
-- Run after 20270102150000_public_bids.sql. Re-running this file is safe.

------------------------------------------------------------------------------
-- 1. How many times someone had bid on an item when they withdrew
------------------------------------------------------------------------------
-- Closed table: only the functions below read or write it.
CREATE TABLE IF NOT EXISTS public.bid_withdrawals (
    listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
    bidder_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    bid_attempts integer NOT NULL,
    withdrawn_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (listing_id, bidder_id)
);
ALTER TABLE public.bid_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bid_withdrawals FROM PUBLIC, anon, authenticated;

-- As in 20261113120000, plus keeping the count
CREATE OR REPLACE FUNCTION public.withdraw_offer(p_listing uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    b bids;
BEGIN
    SELECT * INTO b FROM bids WHERE listing_id = p_listing AND bidder_id = auth.uid() FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'You have no offer on this listing.';
    END IF;
    IF b.status <> 'pending' THEN
        RAISE EXCEPTION 'The seller has already responded to your offer, so it can''t be withdrawn.';
    END IF;
    -- b.bid_attempts already includes any earlier withdrawals (see validate_bid)
    INSERT INTO bid_withdrawals (listing_id, bidder_id, bid_attempts)
    VALUES (b.listing_id, b.bidder_id, b.bid_attempts)
    ON CONFLICT (listing_id, bidder_id) DO UPDATE
        SET bid_attempts = GREATEST(bid_withdrawals.bid_attempts, EXCLUDED.bid_attempts),
            withdrawn_at = now();
    DELETE FROM bids WHERE id = b.id;
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_offer(uuid) TO authenticated;

------------------------------------------------------------------------------
-- 2. A new bid carries on from the withdrawn one
------------------------------------------------------------------------------
-- As in 20270102150000, except the INSERT branch
CREATE OR REPLACE FUNCTION public.validate_bid()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    l RECORD;
    uid uuid := auth.uid();
    used integer;
BEGIN
    IF uid IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT seller_id, status, asking_price INTO l FROM listings WHERE id = NEW.listing_id;

    IF TG_OP = 'INSERT' THEN
        IF l.seller_id = NEW.bidder_id THEN
            RAISE EXCEPTION 'You cannot bid on your own listing.';
        END IF;
        IF l.status IS DISTINCT FROM 'active' THEN
            RAISE EXCEPTION 'This listing is no longer accepting bids.';
        END IF;
        NEW.status := 'pending';
        IF NEW.bid_amount > l.asking_price * 3 THEN
            RAISE EXCEPTION 'The highest bid you can place is 3 times the price (%).', TRUNC(l.asking_price * 3);
        END IF;
        SELECT w.bid_attempts INTO used FROM bid_withdrawals w
        WHERE w.listing_id = NEW.listing_id AND w.bidder_id = NEW.bidder_id;
        -- The first bid is attempt 1, so 6 attempts = the first bid and 5 changes
        IF COALESCE(used, 0) >= 6 THEN
            RAISE EXCEPTION 'You have already changed your bid 5 times on this listing, so you can''t bid on it again.';
        END IF;
        -- Bidding again after a withdrawal counts as one change
        NEW.bid_attempts := COALESCE(used, 0) + 1;
        NEW.amount_set_at := now();
        RETURN NEW;
    END IF;

    -- UPDATE
    IF NEW.listing_id IS DISTINCT FROM OLD.listing_id
        OR NEW.bidder_id IS DISTINCT FROM OLD.bidder_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'Bid ownership cannot be changed.';
    END IF;

    IF uid IS DISTINCT FROM OLD.bidder_id THEN
        RAISE EXCEPTION 'Use the Accept and Make backup buttons to respond to offers.';
    END IF;

    IF l.status <> 'active' OR OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'This bid can no longer be changed.';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'You cannot change the status of your bid.';
    END IF;
    IF OLD.bid_attempts >= 6 THEN
        RAISE EXCEPTION 'You have already changed your bid 5 times on this listing.';
    END IF;
    NEW.bid_attempts := OLD.bid_attempts + 1;
    NEW.amount_set_at := now();
    IF NEW.bid_amount > l.asking_price * 3 THEN
        RAISE EXCEPTION 'The highest bid you can place is 3 times the price (%).', TRUNC(l.asking_price * 3);
    END IF;
    IF NEW.bid_amount < ROUND(l.asking_price * 0.70, 2) THEN
        RAISE EXCEPTION 'Bid amount must be at least 70%% of asking price (minimum: %)', ROUND(l.asking_price * 0.70, 2);
    END IF;
    RETURN NEW;
END;
$$;

------------------------------------------------------------------------------
-- 3. For the bid form: how many bids the signed-in person used on an item they withdrew from
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_withdrawn_bid_attempts(p_listing uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((
        SELECT bid_attempts FROM bid_withdrawals
        WHERE listing_id = p_listing AND bidder_id = auth.uid()
    ), 0);
$$;
REVOKE ALL ON FUNCTION public.my_withdrawn_bid_attempts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_withdrawn_bid_attempts(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
