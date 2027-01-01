-- 20270102150000_public_bids.sql
-- Bidding in the open:
--   1. A bid can be changed 5 times (it was 2), and can be at most 3 times the price,
--      so nobody can fill the page with a joke number everyone sees. Withdrawing and
--      bidding again counts as a change
--   2. listing_bids(): logged-in students see every bid on an item, with the bidder's name
--   3. bid_summary(): number of bids and the highest one, for the Browse cards. Visitors
--      who aren't logged in get only that, through public_listings()
--   4. "Someone bid more than you" notifications
--   5. A live signal when the bids on an item change. It carries no data.
-- The bids table itself stays closed: people read only their own bids and the bids on
-- their own items from it. Everything else goes through the functions here.
-- Needs to run BEFORE the new site goes live; the old site keeps working with it.
-- Re-running this file is safe.

------------------------------------------------------------------------------
-- 1. Bid rules
------------------------------------------------------------------------------
-- When the current amount was placed (created_at stays the time of the first bid).
-- Of two equal bids, the earlier one ranks higher.
ALTER TABLE public.bids ADD COLUMN IF NOT EXISTS amount_set_at timestamptz;
UPDATE public.bids SET amount_set_at = created_at WHERE amount_set_at IS NULL;
ALTER TABLE public.bids ALTER COLUMN amount_set_at SET DEFAULT now();
ALTER TABLE public.bids ALTER COLUMN amount_set_at SET NOT NULL;

-- How many times someone had bid on an item when they withdrew, so that bidding again goes
-- on counting instead of starting from zero. Not the amounts. Written by withdraw_offer().
CREATE TABLE IF NOT EXISTS public.bid_withdrawals (
    listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
    bidder_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    bid_attempts integer NOT NULL,
    withdrawn_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (listing_id, bidder_id)
);
CREATE INDEX IF NOT EXISTS idx_bid_withdrawals_bidder_id ON public.bid_withdrawals (bidder_id);

ALTER TABLE public.bid_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bid_withdrawals FROM anon, authenticated;
GRANT SELECT ON public.bid_withdrawals TO authenticated;

DROP POLICY IF EXISTS "bid_withdrawals_select_own" ON public.bid_withdrawals;
CREATE POLICY "bid_withdrawals_select_own"
ON public.bid_withdrawals FOR SELECT TO authenticated
USING (bidder_id = (SELECT auth.uid()));

-- As in 20261113120000, plus remembering the count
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
    INSERT INTO bid_withdrawals (listing_id, bidder_id, bid_attempts)
    VALUES (b.listing_id, b.bidder_id, b.bid_attempts)
    ON CONFLICT (listing_id, bidder_id)
    DO UPDATE SET bid_attempts = EXCLUDED.bid_attempts, withdrawn_at = now();
    DELETE FROM bids WHERE id = b.id;
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_offer(uuid) TO authenticated;

-- As in 20261113120000, with the new limits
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
        -- Bidding again after withdrawing counts as a change
        SELECT w.bid_attempts INTO used FROM bid_withdrawals w
        WHERE w.listing_id = NEW.listing_id AND w.bidder_id = NEW.bidder_id;
        IF used >= 6 THEN
            RAISE EXCEPTION 'You have used all 5 changes on this item, so you can''t bid on it again.';
        END IF;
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
-- 2. Every bid on an item, highest first
------------------------------------------------------------------------------
-- Open items: anyone logged in. Sold items: only the seller, the buyer and the backup
-- buyer, who are the only ones who can open the page. Declined bids are left out while
-- an item is open. That someone is the backup buyer is not said.
CREATE OR REPLACE FUNCTION public.listing_bids(p_listing uuid)
RETURNS TABLE (
    id uuid,
    bidder_id uuid,
    bidder_name text,
    bidder_photo text,
    bidder_rating numeric,
    amount numeric,
    changes integer,
    placed_at timestamptz,
    accepted boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT b.id, b.bidder_id, p.name::text, p.profile_photo_url::text, p.rating_avg::numeric,
           b.bid_amount, b.bid_attempts - 1, b.amount_set_at, b.status = 'selected'
    FROM bids b
    JOIN listings l ON l.id = b.listing_id
    JOIN profiles p ON p.id = b.bidder_id
    WHERE b.listing_id = p_listing
      AND auth.uid() IS NOT NULL
      AND NOT COALESCE(p.banned, false)
      AND (
          (l.status = 'active' AND b.status = 'pending')
          OR (l.status = 'sold' AND auth.uid() IN (l.seller_id, l.selected_bidder_id, l.backup_bidder_id))
      )
    ORDER BY b.bid_amount DESC, b.amount_set_at, b.id
    LIMIT 200;
$$;
REVOKE ALL ON FUNCTION public.listing_bids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listing_bids(uuid) TO authenticated;

------------------------------------------------------------------------------
-- 3. Number of bids and the highest one, for cards
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bid_summary(p_listing uuid)
RETURNS TABLE (bid_count integer, highest_bid numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT count(*)::integer, max(b.bid_amount)
    FROM bids b
    JOIN listings l ON l.id = b.listing_id AND l.status = 'active'
    JOIN profiles p ON p.id = b.bidder_id AND NOT COALESCE(p.banned, false)
    WHERE b.listing_id = p_listing AND b.status = 'pending';
$$;
REVOKE ALL ON FUNCTION public.bid_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bid_summary(uuid) TO authenticated;

-- As in 20261113120000, plus bid_count and highest_bid
DROP FUNCTION IF EXISTS public.search_listings(text, text, text, integer, integer);
CREATE FUNCTION public.search_listings(
    p_query text DEFAULT '',
    p_category text DEFAULT NULL,
    p_sort text DEFAULT 'newest',
    p_limit integer DEFAULT 24,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    id uuid,
    title text,
    description text,
    asking_price numeric,
    category text,
    product_age text,
    photos text[],
    status text,
    created_at timestamptz,
    seller_id uuid,
    seller jsonb,
    bid_count integer,
    highest_bid numeric,
    total_count bigint
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    WITH words AS (
        SELECT array_remove(regexp_split_to_array(lower(btrim(COALESCE(p_query, ''))), '\s+'), '') AS w
    ),
    matches AS (
        SELECT l.*
        FROM listings l, words
        WHERE l.status = 'active'
          AND (
              p_category IS NULL OR p_category = '' OR p_category = 'All'
              OR (p_category = 'Others' AND NOT public.is_standard_category(l.category))
              OR l.category = p_category
          )
          AND NOT EXISTS (
              SELECT 1 FROM unnest(words.w) AS word
              WHERE strpos(public.listing_search_text(l.title, l.description, l.category), word) = 0
          )
          AND (
              cardinality(words.w) = 0
              OR public.listing_search_text(l.title, l.description, l.category)
                 LIKE '%' || replace(replace(replace(words.w[1], '\', '\\'), '%', '\%'), '_', '\_') || '%'
          )
    ),
    page AS (
    SELECT m.id, m.title, m.description, m.asking_price, m.category, m.product_age, m.photos,
           m.status::text AS status, m.created_at, m.seller_id,
           jsonb_build_object(
               'id', p.id, 'name', p.name,
               'profile_photo_url', p.profile_photo_url, 'rating_avg', p.rating_avg
           ) AS seller,
           count(*) OVER () AS total_count,
           row_number() OVER (ORDER BY
               CASE WHEN p_sort = 'price_low' THEN m.asking_price END ASC,
               CASE WHEN p_sort = 'price_high' THEN m.asking_price END DESC,
               m.created_at DESC,
               m.id
           ) AS place
    FROM matches m
    LEFT JOIN profiles p ON p.id = m.seller_id
    ORDER BY place
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 24), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    )
    SELECT g.id, g.title, g.description, g.asking_price, g.category, g.product_age, g.photos,
           g.status, g.created_at, g.seller_id, g.seller, b.bid_count, b.highest_bid, g.total_count
    FROM page g, LATERAL public.bid_summary(g.id) b
    ORDER BY g.place;
$$;
REVOKE ALL ON FUNCTION public.search_listings(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_listings(text, text, text, integer, integer) TO authenticated;

-- As in 20270101140000, plus bid_count and highest_bid. Never who placed the bids.
DROP FUNCTION IF EXISTS public.public_listings(text, text, integer, integer, uuid);
CREATE FUNCTION public.public_listings(
    p_query text DEFAULT '',
    p_category text DEFAULT NULL,
    p_limit integer DEFAULT 24,
    p_offset integer DEFAULT 0,
    p_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    title text,
    asking_price numeric,
    category text,
    photos text[],
    bid_count integer,
    highest_bid numeric,
    total_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH page AS (
    SELECT l.id, l.title, l.asking_price, l.category, l.photos, l.created_at,
           count(*) OVER () AS total_count
    FROM listings l
    JOIN profiles p ON p.id = l.seller_id
    WHERE l.status = 'active'
      AND NOT COALESCE(p.banned, false)
      AND (p_id IS NULL OR l.id = p_id)
      AND NOT EXISTS (
          SELECT 1 FROM user_settings s
          WHERE s.user_id = l.seller_id AND NOT s.show_listings_publicly
      )
      -- Version numbers are dates, so later ones sort after earlier ones
      AND (
          SELECT c.notice_version FROM consent_records c
          WHERE c.user_id = l.seller_id
          ORDER BY c.accepted_at DESC
          LIMIT 1
      ) COLLATE "C" >= '2026-12-30-2'
      AND (
          p_category IS NULL OR p_category = ''
          OR (p_category = 'Others' AND NOT public.is_standard_category(l.category))
          OR l.category = p_category
      )
      -- Every word must be in the title or category. The description isn't searched,
      -- because visitors can't see it.
      AND NOT EXISTS (
          SELECT 1
          FROM unnest(regexp_split_to_array(lower(btrim(left(COALESCE(p_query, ''), 100))), '\s+')) AS word
          WHERE strpos(lower(l.title || ' ' || l.category), word) = 0
      )
    ORDER BY l.created_at DESC, l.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 24), 1), 48)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    )
    SELECT g.id, g.title, g.asking_price, g.category, g.photos, b.bid_count, b.highest_bid, g.total_count
    FROM page g, LATERAL public.bid_summary(g.id) b
    ORDER BY g.created_at DESC, g.id;
$$;
REVOKE ALL ON FUNCTION public.public_listings(text, text, integer, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_listings(text, text, integer, integer, uuid) TO anon, authenticated;

------------------------------------------------------------------------------
-- 4. "Someone bid more than you"
------------------------------------------------------------------------------
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
        'new_offer', 'offer_changed', 'offer_accepted', 'listing_sold', 'backup_chosen',
        'deal_cancelled', 'listing_relisted', 'new_message', 'report_reviewed',
        'warning_received', 'account_banned', 'account_unbanned', 'listing_removed',
        'listing_expired', 'privacy_request_update', 'listing_restored',
        'buyer_cancelled_relisted', 'buyer_cancelled_promoted',
        'moderator_message', 'meetup_update', 'outbid'
    ));

-- It can be turned off in Settings (OPTIONAL_NOTIFICATIONS in src/lib/settings.ts)
ALTER TABLE public.user_settings DROP CONSTRAINT IF EXISTS user_settings_muted_notifications_check;
ALTER TABLE public.user_settings ADD CONSTRAINT user_settings_muted_notifications_check CHECK (
    array_position(muted_notifications, NULL) IS NULL
    AND cardinality(muted_notifications) <= 7
    AND muted_notifications <@ ARRAY[
        'new_message', 'new_offer', 'offer_changed', 'listing_expired',
        'listing_sold', 'listing_relisted', 'outbid'
    ]
);

-- As in 20261113120000, plus telling whoever just lost the highest bid
CREATE OR REPLACE FUNCTION public.notify_on_bid()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    seller uuid;
    best numeric;
    loser uuid;
BEGIN
    SELECT seller_id INTO seller FROM listings WHERE id = NEW.listing_id;
    IF TG_OP = 'INSERT' THEN
        PERFORM notify(seller, 'new_offer', NEW.listing_id, NEW.bidder_id);
    ELSIF NEW.bid_amount IS DISTINCT FROM OLD.bid_amount THEN
        PERFORM notify(seller, 'offer_changed', NEW.listing_id, NEW.bidder_id);
    ELSE
        RETURN NULL;
    END IF;

    SELECT max(bid_amount) INTO best FROM bids
    WHERE listing_id = NEW.listing_id AND bidder_id <> NEW.bidder_id AND status = 'pending';

    -- Only when this bid takes the lead, not when the leader raises their own
    IF best IS NULL OR NEW.bid_amount <= best
        OR (TG_OP = 'UPDATE' AND OLD.bid_amount > best)
    THEN
        RETURN NULL;
    END IF;

    FOR loser IN
        SELECT bidder_id FROM bids
        WHERE listing_id = NEW.listing_id AND bidder_id <> NEW.bidder_id
          AND status = 'pending' AND bid_amount = best
    LOOP
        -- One unread notification per item, however long the bidding goes on
        UPDATE notifications SET created_at = now(), actor_id = NEW.bidder_id
        WHERE user_id = loser AND kind = 'outbid' AND listing_id = NEW.listing_id AND read_at IS NULL;
        IF NOT FOUND THEN
            PERFORM notify(loser, 'outbid', NEW.listing_id, NEW.bidder_id);
        END IF;
    END LOOP;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_on_bid() FROM PUBLIC, anon, authenticated;

------------------------------------------------------------------------------
-- 5. Live updates: open pages reload the bids when they get this signal
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.signal_bids_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Supabase owns the realtime schema, and it is missing in some test databases
    IF to_regprocedure('realtime.send(jsonb, text, text, boolean)') IS NOT NULL THEN
        EXECUTE 'SELECT realtime.send($1, $2, $3, $4)'
        USING '{}'::jsonb, 'changed', 'bids:' || COALESCE(NEW.listing_id, OLD.listing_id)::text, true;
    END IF;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;   -- a bid must never fail because the signal did
END;
$$;
REVOKE ALL ON FUNCTION public.signal_bids_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_signal_bids_changed ON public.bids;
CREATE TRIGGER trg_signal_bids_changed
    AFTER INSERT OR DELETE OR UPDATE OF bid_amount, status ON public.bids
    FOR EACH ROW EXECUTE PROCEDURE public.signal_bids_changed();

-- Logged-in people can listen. Nobody can send: only the trigger does.
DO $$
BEGIN
    IF to_regclass('realtime.messages') IS NULL THEN
        RETURN;
    END IF;
    EXECUTE 'DROP POLICY IF EXISTS "bids_live_receive" ON realtime.messages';
    EXECUTE 'CREATE POLICY "bids_live_receive" ON realtime.messages FOR SELECT TO authenticated
             USING (extension = ''broadcast'' AND (SELECT realtime.topic()) LIKE ''bids:%'')';
END $$;

------------------------------------------------------------------------------
-- 6. "Download my data"
------------------------------------------------------------------------------
-- As in 20270102120000, plus withdrawn bids
CREATE OR REPLACE FUNCTION public.export_my_data()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'You need to be logged in.';
    END IF;
    RETURN jsonb_build_object(
        'exported_at', now(),
        'about_this_file', 'A copy of the personal data GoodsMandi holds about you. Photos are listed by web address and are not included in the file.',
        'not_included', 'Reports that other students made about you, because they contain other people''s information. Write to us from Settings if you want to know about them.',
        'account', (SELECT jsonb_build_object('id', u.id, 'email', u.email, 'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at)
                    FROM auth.users u WHERE u.id = me),
        'profile', (SELECT to_jsonb(p) FROM profiles p WHERE p.id = me),
        'settings', (SELECT to_jsonb(s) - 'user_id' FROM user_settings s WHERE s.user_id = me),
        'listings', COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at) FROM listings l WHERE l.seller_id = me), '[]'::jsonb),
        'withdrawn_bids', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'bidder_id' ORDER BY w.withdrawn_at) FROM bid_withdrawals w WHERE w.bidder_id = me), '[]'::jsonb),
        'offers_made', COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.created_at) FROM bids b WHERE b.bidder_id = me), '[]'::jsonb),
        'messages', COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at) FROM chat_messages m
                              WHERE m.sender_id = me OR m.recipient_id = me), '[]'::jsonb),
        'chat_choices', COALESCE((SELECT jsonb_agg(to_jsonb(cp) - 'user_id') FROM chat_prefs cp WHERE cp.user_id = me), '[]'::jsonb),
        'blocked_people', COALESCE((SELECT jsonb_agg(to_jsonb(ub) - 'blocker_id' ORDER BY ub.created_at) FROM user_blocks ub WHERE ub.blocker_id = me), '[]'::jsonb),
        'ratings_given', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at) FROM ratings r WHERE r.rater_id = me), '[]'::jsonb),
        'ratings_received', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at) FROM ratings r WHERE r.rated_user_id = me), '[]'::jsonb),
        'reports_made', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM reports x WHERE x.reporter_id = me), '[]'::jsonb),
        'notifications', COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at) FROM notifications n WHERE n.user_id = me), '[]'::jsonb),
        'consent_records', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.accepted_at) FROM consent_records c WHERE c.user_id = me), '[]'::jsonb),
        'privacy_requests', COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at) FROM privacy_requests q WHERE q.user_id = me), '[]'::jsonb)
    );
END;
$$;
REVOKE ALL ON FUNCTION public.export_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.export_my_data() TO authenticated;

-- The API reads the new function shapes straight away
NOTIFY pgrst, 'reload schema';
